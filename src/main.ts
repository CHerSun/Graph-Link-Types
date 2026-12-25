import { Plugin, Notice , App, PluginSettingTab, Setting} from 'obsidian';
import type { TextComponent } from 'obsidian';
import type { DataviewApi } from 'obsidian-dataview';
import { dataviewApi } from 'src/runtime';
import { ObsidianRenderer, StageWithFarewell, GraphLinkTypesPluginSettings, NumericSetting } from 'src/types';
import { LinkManager } from 'src/linkManager';
import { DEFAULT_LINE_THICKNESS, DEFAULT_ARROWHEAD_SIZE, DEFAULT_BRIGHTNESS } from 'src/arrows';

const DEFAULT_SETTINGS: GraphLinkTypesPluginSettings = {
    tagColors: false, // By default, the feature is enabled
    tagNames: true,
    tagLegend: true,
    showArrows: true,
};

// layout-change events come in bursts; one delayed lookup per burst is enough.
const RENDERER_BIND_DELAY = 250;

// A graph view that has just been opened needs a moment before its renderer is ready. Give up after this many lookups.
const MAX_BIND_ATTEMPTS = 40;

// How often the arrows are compared with the links the graph currently shows. That happens while a frame is
// drawn, so a graph that lies still costs nothing.
const SYNC_INTERVAL_MS = 150;

// Dataview reports every re-indexed file separately; let a burst of saves settle before re-checking link types.
const TYPE_REFRESH_DELAY = 500;

class GraphLinkTypesSettingTab extends PluginSettingTab {
    plugin: GraphLinkTypesPlugin;

    constructor(app: App, plugin: GraphLinkTypesPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display(): void {
        const {containerEl} = this;
        containerEl.empty();
    
        new Setting(containerEl)
            .setName('Type Names')
            .setDesc('Toggle to enable or disable link type names in the graph view.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.tagNames)
                .onChange(async (value) => {
                    this.plugin.settings.tagNames = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));
    
        new Setting(containerEl)
            .setName('Type Colors')
            .setDesc('Toggle to enable or disable link type colors in the graph view.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.tagColors)
                .onChange(async (value) => {
                    this.plugin.settings.tagColors = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));
    
        // Define the nested setting for the legend
        new Setting(containerEl)
            .setName('Show Legend')
            .setDesc('Toggle to show or hide the legend for link type colors in the graph view.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.tagLegend)
                .onChange(async (value) => {
                    this.plugin.settings.tagLegend = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));

        new Setting(containerEl)
            .setName('Arrowheads')
            .setDesc('Draw an arrowhead where each link points. Without them, links are drawn as lines.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showArrows)
                .onChange(async (value) => {
                    this.plugin.settings.showArrows = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));

        // The first two take decimals as they are: their defaults are shown with one, so that it is seen
        this.numberSetting('Line thickness', 'How thick a link\'s line is, in pixels', 'lineThickness', DEFAULT_LINE_THICKNESS, 1);
        this.numberSetting('Arrowhead size', 'How large the arrowheads are, compared with their usual size', 'arrowheadSize', DEFAULT_ARROWHEAD_SIZE, 1);
        this.numberSetting('Brightness', 'How strongly links are drawn, in percent, while no note is pointed at', 'brightnessNormal', DEFAULT_BRIGHTNESS.normal);
        this.numberSetting('Brightness while faded', 'How strongly links are drawn, in percent, while a note is pointed at that they do not touch', 'brightnessDimmed', DEFAULT_BRIGHTNESS.dimmed);
        this.numberSetting('Brightness while bright', 'How strongly links are drawn, in percent, while they touch the note that is pointed at', 'brightnessHighlighted', DEFAULT_BRIGHTNESS.highlighted);
    }

    // A setting that is a number. Its field may be left empty, which means the default; the empty field shows it,
    // with as many places behind the point as given, so that a default which takes decimals is seen to.
    private numberSetting(name: string, what: string, key: NumericSetting, fallback: number, decimals = 0): void {
        const shown = fallback.toFixed(decimals);
        new Setting(this.containerEl)
            .setName(name)
            .setDesc(`${what}. Leave the field empty to use the default, ${shown}.`)
            .addText((text) => text
                .setPlaceholder(shown)
                .setValue(this.plugin.settings[key] === undefined ? '' : String(this.plugin.settings[key]))
                .onChange(async (value) => {
                    const number = parseFloat(value);
                    // Empty, or not a number: back to the default, and nothing saved for it
                    if (value.trim() !== '' && Number.isFinite(number) && number >= 0) {
                        this.plugin.settings[key] = number;
                    } else {
                        delete this.plugin.settings[key];
                    }
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));
    }
}


export default class GraphLinkTypesPlugin extends Plugin {
    
    settings: GraphLinkTypesPluginSettings;
    api: DataviewApi | null = null;
    currentRenderer: ObsidianRenderer | null = null;
    animationFrameId: number | null = null;
    linkManager = new LinkManager();
    indexReady = false;
    private bindTimer: number | null = null;
    private bindAttempts = 0;
    private syncPending = false;
    private refreshTimer: number | null = null;
    private pendingRefresh: Set<string> | null = new Set<string>(); // null means: every page
    private appliedSettings: GraphLinkTypesPluginSettings;
    private lastSync = 0;
    // PIXI's renderer the plugin draws along with, and the stage it watches over (see hookIntoRenders). Both are
    // what the plugin hooked, which may no longer be what the graph goes by.
    private hookedRenderer: ObsidianRenderer['px']['renderer'] | null = null;
    private hookedStage: StageWithFarewell | null = null;
    private reportedDrawError = false;
    // Whether Obsidian drew a frame since this plugin last drew one of its own, whether the frame being drawn
    // is one of the plugin's own, and whether any arrow was still fading at the last update
    private obsidianDrew = false;
    private ownFrame = false;
    private fading = false;

    // Lifecycle method called when the plugin is loaded
    async onload(): Promise<void> {

        await this.loadSettings();
        this.addSettingTab(new GraphLinkTypesSettingTab(this.app, this));
        // The theme turned over: every colour is drawn again
        this.linkManager.onThemeChanged = () => this.requestDraw();
        // Obsidian says which note a link points at
        this.linkManager.resolveLink = (linkpath, sourcePath) =>
            this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath)?.path ?? null;

        // Try to get Dataview's API — may not be there yet if Dataview
        // loads after this plugin
        this.api = dataviewApi();
        if (!this.api) {
            // Dataview not ready yet — wait for its API registration event
            // @ts-ignore
            this.registerEvent(this.app.metadataCache.on("dataview:api-ready", () => {
                this.useDataview(dataviewApi());
                this.initEventHandlers();
            }));
            return;
        }

        this.useDataview(this.api);
        this.initEventHandlers();
    }

    // Take Dataview's API as it is just now. Its index may have been built long before this plugin was switched
    // on, and "dataview:index-ready" may not come again: its types can be trusted from the start if it is ready.
    private useDataview(api: DataviewApi | null): void {
        this.api = api;
        this.linkManager.api = api;
        this.indexReady = Boolean(api?.index?.initialized);
    }

    // Called when the plugin is disabled or Obsidian quits: leave the graph as it was before the plugin loaded.
    onunload(): void {
        this.dropRenderer();
        this.linkManager.unload();
    }

    // Stop drawing on the current graph and take the labels down. For when its view is gone, or on unload.
    private dropRenderer(): void {
        this.cancelPendingWork();
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.pendingRefresh = new Set<string>();
        const renderer = this.currentRenderer;
        if (!renderer) {
            return;
        }
        // This graph is let go of whatever meets the code below. Obsidian may have destroyed its stage since, with
        // all that was on it: an exception half-way through once left the plugin bound to a graph that was gone,
        // and it drew on no graph again until it was switched off and on.
        this.currentRenderer = null;
        this.stopDrawingWithObsidian();
        try {
            this.linkManager.destroyMap(renderer);
        } catch (error) {
            console.error('Graph Link Types could not take its arrows off the graph', error);
        }
        this.linkManager.reset();
    }

    private initEventHandlers(): void {
        // Handle layout changes
        this.registerEvent(this.app.workspace.on('layout-change', () => {
            this.handleLayoutChange();
        }));

        // @ts-ignore
        this.registerEvent(this.app.metadataCache.on("dataview:index-ready", () => {
            this.indexReady = true;
            // Types looked up before the index was ready may have come back empty: check every link again.
            this.scheduleTypeRefresh(null);
        }));

        // @ts-ignore
        this.registerEvent(this.app.metadataCache.on("dataview:metadata-change", (_type: string, file: string) => {
            if (this.indexReady) {
                this.scheduleTypeRefresh(file);
            }
        }));

        // Pick up a graph view that is already open. One that opens later announces itself with a layout-change.
        this.handleLayoutChange();
    }

    // Re-read the types of the links that start in the given page ("null": in every page), once the
    // notifications have settled. Only links whose type really changed get a new label.
    private scheduleTypeRefresh(sourceId: string | null): void {
        if (sourceId === null) {
            this.pendingRefresh = null;
        } else if (this.pendingRefresh !== null) {
            this.pendingRefresh.add(sourceId);
        }
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = window.setTimeout(() => {
            this.refreshTimer = null;
            if (this.currentRenderer) {
                this.linkManager.refreshLinkTypes(this.currentRenderer, this.pendingRefresh, this.settings);
                // Swapped labels still have to be placed
                this.requestDraw();
            }
            this.pendingRefresh = new Set<string>();
        }, TYPE_REFRESH_DELAY);
        this.requestDraw();
    }

    // Called after a setting is toggled
    onSettingsChanged(): void {
        const previous = this.appliedSettings;
        this.appliedSettings = { ...this.settings };
        if (!this.currentRenderer) {
            return;
        }
        if (previous.tagColors !== this.settings.tagColors) {
            // A link takes its colour when it is put on the graph
            this.linkManager.destroyMap(this.currentRenderer);
        } else if (previous.tagLegend !== this.settings.tagLegend) {
            this.linkManager.setLegendVisible(this.settings.tagLegend);
        }
        // Everything else only changes how the arrows are drawn, which the next frame picks up
        this.linkManager.invalidate();
        this.requestDraw();
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
        this.appliedSettings = { ...this.settings };
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    // Find the first valid graph renderer in the workspace
    findRenderer(): ObsidianRenderer | null {
        let graphLeaves = this.app.workspace.getLeavesOfType('graph');
        for (const leaf of graphLeaves) {
            // @ts-ignore
            const renderer = leaf.view.renderer;
            if (this.isObsidianRenderer(renderer)) {
                return renderer;
            }
        }

        graphLeaves = this.app.workspace.getLeavesOfType('localgraph');
        for (const leaf of graphLeaves) {
            // @ts-ignore
            const renderer = leaf.view.renderer;
            if (this.isObsidianRenderer(renderer)) {
                return renderer;
            }
        }
        return null;
    }
    
    handleLayoutChange(): void {
        // Coalesce a burst of events into a single delayed lookup. Each event used to cancel the
        // pending frame and then wait on a poll of its own; an event arriving during that wait had
        // nothing to cancel and started an animation loop of its own when its poll found a renderer,
        // so loops piled up over the session and every one of them redrew the graph each frame.
        this.bindAttempts = 0;
        this.scheduleBind();
    }

    // Look for the graph view a little later; events that arrive within the delay share this one lookup.
    private scheduleBind(): void {
        if (this.bindTimer !== null) {
            window.clearTimeout(this.bindTimer);
        }
        this.bindTimer = window.setTimeout(() => {
            this.bindTimer = null;
            this.checkAndUpdateRenderer();
        }, RENDERER_BIND_DELAY);
    }

    // Whether any graph view is open, ready or not
    private hasGraphView(): boolean {
        return this.app.workspace.getLeavesOfType('graph').length > 0
            || this.app.workspace.getLeavesOfType('localgraph').length > 0;
    }

    // Look for a graph to draw on again shortly, as long as one is open: a view that Obsidian is building anew
    // has no stage for a moment. Given up on eventually, so that nothing looks for ever.
    private lookAgain(): void {
        if (this.hasGraphView() && this.bindAttempts++ < MAX_BIND_ATTEMPTS) {
            this.scheduleBind();
        }
    }

    checkAndUpdateRenderer(): void {
        const newRenderer = this.findRenderer();
        if (!newRenderer) {
            this.dropRenderer();
            this.lookAgain();
            return;
        }
        this.bindAttempts = 0;
        newRenderer.px.stage.sortableChildren = true;
        // Another view than the one drawn on so far; or the same one with another PIXI application, which Obsidian
        // makes for it now and then (see hookIntoRenders). The labels belong to the stage that went, whichever
        // it is: they cannot simply be moved over.
        if (newRenderer !== this.currentRenderer
            || (this.hookedRenderer && newRenderer.px.renderer !== this.hookedRenderer)) {
            this.dropRenderer();
            this.currentRenderer = newRenderer;
            this.reportedDrawError = false;
            this.hookIntoRenders(newRenderer);
        }
        this.requestDraw();
    }

    // Draw the arrows as part of every frame Obsidian draws. Obsidian moves its notes and lines and draws them
    // in one go, and asks for its next frame right there, so a loop of this plugin's own would always run after
    // that in every frame, and what it moved would reach the screen a frame late. PIXI announces each frame
    // just before drawing it: that is where the arrows are brought in step with what Obsidian just moved.
    private hookIntoRenders(renderer: ObsidianRenderer): void {
        const hook = renderer.px.renderer;
        if (hook && typeof hook.on === 'function') {
            hook.on('prerender', this.beforeRender);
            this.hookedRenderer = hook;
        }
        // And take leave when the stage goes. Obsidian makes a graph view a new PIXI application whenever the
        // iframe it draws in is loaded again, which happens as a session starts. The old stage is destroyed with
        // all that was on it, labels and legend included, and nothing else tells: the hook stays with a renderer
        // that draws no more.
        const stage = renderer.px.stage as StageWithFarewell;
        if (typeof stage.once === 'function') {
            this.hookedStage = stage;
            stage.once('destroyed', this.stageDestroyed);
        }
    }

    // The stage the plugin drew on is being destroyed, with all that was on it. The view is closing, or about to
    // get a new application: that one is not there yet, so look for it shortly.
    private stageDestroyed = (): void => {
        this.dropRenderer();
        this.lookAgain();
    };

    // Take leave of what was hooked, which by now may not be what the graph goes by: when Obsidian made a view
    // a new application without destroying the old one, the hook is still with that one.
    private stopDrawingWithObsidian(): void {
        if (this.hookedRenderer) {
            this.hookedRenderer.off('prerender', this.beforeRender);
            this.hookedRenderer = null;
        }
        if (this.hookedStage) {
            // A stage that is saying goodbye just now takes its listeners off itself
            if (!this.hookedStage.destroyed) {
                this.hookedStage.off('destroyed', this.stageDestroyed);
            }
            this.hookedStage = null;
        }
    }

    // Runs inside Obsidian's render, after it has moved everything and before anything is drawn
    private beforeRender = (): void => {
        const renderer = this.currentRenderer;
        if (!renderer) {
            return;
        }
        // An exception here would surface in Obsidian's own frame, which then never asks for the next one
        try {
            const now = performance.now();

            // Now and then, bring the arrows in line with the links the graph shows at the moment. They change
            // with the filters, and whenever a local graph moves to another note. Only what differs is touched.
            if (this.syncPending || now - this.lastSync >= SYNC_INTERVAL_MS) {
                this.syncPending = false;
                this.lastSync = now;
                this.linkManager.syncLinks(renderer, renderer.links, this.settings);
            }

            if (!this.ownFrame) {
                this.obsidianDrew = true;
            }

            // Move the arrows that need it. Some may be on their way from one strength to another, as while a
            // note is pointed at; Obsidian asks for no frame to carry them further, so this does.
            this.fading = this.linkManager.update(renderer, this.settings);
            if (this.fading) {
                this.askForFrame();
            }
        } catch (error) {
            // Not knowing whether any is still fading, ask for no frame of its own: one that throws every time
            // would otherwise never stop asking
            this.fading = false;
            if (!this.reportedDrawError) {
                // Once per graph: this runs on every frame, and one report tells the story
                this.reportedDrawError = true;
                console.error('Graph Link Types could not draw its arrows', error);
            }
        }
    };

    // Make sure the arrows are drawn once more, and before that compared with the graph's links. For a change
    // made by the plugin itself while the graph lies still: Obsidian is not about to draw a frame then. While
    // the graph moves, the arrows are drawn with its frames anyway.
    private requestDraw(): void {
        if (!this.currentRenderer) {
            return;
        }
        this.syncPending = true;
        // This is asked for outside any frame, so a frame of Obsidian's that is on record is an earlier one
        this.obsidianDrew = false;
        this.askForFrame();
    }

    // Ask for one frame. A frame that is already asked for counts; they are never stacked.
    private askForFrame(): void {
        if (this.animationFrameId === null) {
            this.animationFrameId = requestAnimationFrame(this.tick);
        }
    }

    // Draw the graph once, now; beforeRender() runs inside that
    private tick = (): void => {
        this.animationFrameId = null;
        const renderer = this.currentRenderer;
        if (!renderer) {
            return;
        }
        // The view may have been closed since this frame was asked for, or Obsidian may be building it anew: the
        // graph is looked for again, for it may be back in a moment
        if (!this.isObsidianRenderer(renderer)) {
            this.dropRenderer();
            this.lookAgain();
            return;
        }
        // The view is there, but with another application than the one the plugin draws along with: that one went
        // without a word (see hookIntoRenders). Bind anew, which asks for a frame of its own.
        if (this.hookedRenderer && renderer.px.renderer !== this.hookedRenderer) {
            this.checkAndUpdateRenderer();
            return;
        }
        // Obsidian is drawing frames of its own just now, and they carry the arrows: one of this plugin's own
        // would only draw the same frame again. It goes on being asked for while arrows are still fading, in
        // case Obsidian's frames stop before they have got there.
        const obsidianIsDrawing = this.obsidianDrew;
        this.obsidianDrew = false;
        if (obsidianIsDrawing) {
            if (this.fading) {
                this.askForFrame();
            }
            return;
        }
        this.ownFrame = true;
        try {
            if (typeof renderer.px.render === 'function') {
                renderer.px.render();
            } else {
                this.beforeRender();
            }
        } finally {
            this.ownFrame = false;
        }
    };

    // Stop the frame asked for last and drop any pending renderer lookup.
    private cancelPendingWork(): void {
        if (this.animationFrameId !== null) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }
        if (this.bindTimer !== null) {
            window.clearTimeout(this.bindTimer);
            this.bindTimer = null;
        }
    }

    private isObsidianRenderer(renderer: any): renderer is ObsidianRenderer {
        return renderer 
            && renderer.px 
            && renderer.px.stage 
            // A stage that Obsidian destroyed is still there for a moment, and is no graph
            && !renderer.px.stage.destroyed
            && typeof renderer.panX === 'number'
            && typeof renderer.panY === 'number'
            && typeof renderer.px.stage.addChild === 'function' 
            && typeof renderer.px.stage.removeChild === 'function'
            && Array.isArray(renderer.links);
    }

}

