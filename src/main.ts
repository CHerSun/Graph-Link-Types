import { Plugin, Notice , App, PluginSettingTab, Setting} from 'obsidian';
import { getAPI } from 'obsidian-dataview';
import { ObsidianRenderer, GraphLinkTypesPluginSettings } from 'src/types';
import { LinkManager } from 'src/linkManager';

const DEFAULT_SETTINGS: GraphLinkTypesPluginSettings = {
    tagColors: false, // By default, the feature is enabled
    tagNames: true,
    tagLegend: true,
    showArrows: true,
    halfArrowheads: false,
};

// layout-change events come in bursts; one delayed lookup per burst is enough.
const RENDERER_BIND_DELAY = 250;

// A graph view that has just been opened needs a moment before its renderer is ready. Give up after this many lookups.
const MAX_BIND_ATTEMPTS = 40;

// Like Obsidian's own graph renderer: stop asking for animation frames once nothing has moved for this many
// frames, and look in this often instead.
const IDLE_FRAMES = 60;
const IDLE_POLL_MS = 100;

// How often the labels are compared with the links the graph currently shows.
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
            .setDesc('Draw an arrowhead where each link points, whether Type Colors is on or not. Two notes that link to each other with the same type get one line with a head at each end.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showArrows)
                .onChange(async (value) => {
                    this.plugin.settings.showArrows = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));

        new Setting(containerEl)
            .setName('Half Arrowheads')
            .setDesc('When two notes link to each other with different types, draw only the outer half of each arrowhead, so that the two lines are easier to tell apart.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.halfArrowheads)
                .onChange(async (value) => {
                    this.plugin.settings.halfArrowheads = value;
                    await this.plugin.saveSettings();
                    this.plugin.onSettingsChanged();
                }));
    }
}


export default class GraphLinkTypesPlugin extends Plugin {
    
    settings: GraphLinkTypesPluginSettings;
    api: ReturnType<typeof getAPI> = null;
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
    private pollTimer: number | null = null;
    private idleFrames = 0;
    private lastSync = 0;
    private inputEl: HTMLElement | null = null;

    // Lifecycle method called when the plugin is loaded
    async onload(): Promise<void> {

        await this.loadSettings();
        this.addSettingTab(new GraphLinkTypesSettingTab(this.app, this));

        // Try to get Dataview API — may not be ready yet if Dataview
        // loads after this plugin (class field initializers run before
        // any lifecycle method, so getAPI() at construction time fails)
        this.api = getAPI();
        if (!this.api) {
            // Dataview not ready yet — wait for its API registration event
            // @ts-ignore
            this.registerEvent(this.app.metadataCache.on("dataview:api-ready", () => {
                this.api = getAPI();
                this.linkManager.api = this.api;
                this.initEventHandlers();
            }));
            return;
        }

        this.linkManager.api = this.api;
        this.initEventHandlers();
    }

    // Called when the plugin is disabled or Obsidian quits: leave the graph as it was before the plugin loaded.
    onunload(): void {
        this.dropRenderer();
        this.linkManager.unload();
    }

    // Stop drawing on the current graph and take the labels down. For when its view is gone, or on unload.
    private dropRenderer(): void {
        this.detachInput();
        this.cancelPendingWork();
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.pendingRefresh = new Set<string>();
        if (this.currentRenderer) {
            this.linkManager.destroyMap(this.currentRenderer);
            this.currentRenderer = null;
            this.linkManager.reset();
        }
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
                this.startLoop();
            }
            this.pendingRefresh = new Set<string>();
        }, TYPE_REFRESH_DELAY);
        this.startLoop();
    }

    // Called after a setting is toggled
    onSettingsChanged(): void {
        const previous = this.appliedSettings;
        this.appliedSettings = { ...this.settings };
        if (!this.currentRenderer) {
            return;
        }
        if (previous.tagColors !== this.settings.tagColors || previous.showArrows !== this.settings.showArrows) {
            // Lines and arrowheads are made per link, so these two toggles rebuild them
            this.linkManager.destroyMap(this.currentRenderer);
        } else if (previous.tagLegend !== this.settings.tagLegend) {
            this.linkManager.setLegendVisible(this.settings.tagLegend);
        }
        // Showing or hiding names, or the shape of the arrowheads, changes every arrow, moved or not
        this.linkManager.invalidate();
        this.startLoop();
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

    checkAndUpdateRenderer(): void {
        const newRenderer = this.findRenderer();
        if (!newRenderer) {
            this.dropRenderer();
            // A graph view that is still opening does not have its stage yet: look again, but give up eventually.
            if (this.hasGraphView() && this.bindAttempts++ < MAX_BIND_ATTEMPTS) {
                this.scheduleBind();
            }
            return;
        }
        this.bindAttempts = 0;
        newRenderer.px.stage.sortableChildren = true;
        if (newRenderer !== this.currentRenderer) {
            // The labels were made for another graph, or for none yet: they cannot simply be moved over.
            this.dropRenderer();
            this.currentRenderer = newRenderer;
            this.attachInput(newRenderer);
        }
        this.startLoop();
    }

    // Input on the graph means its view is about to move: wake the loop at once instead of on its next poll.
    private wake = (): void => {
        if (this.pollTimer !== null) {
            window.clearTimeout(this.pollTimer);
            this.pollTimer = null;
            this.idleFrames = 0;
            this.animationFrameId = requestAnimationFrame(this.tick);
        }
    };

    // Obsidian puts a canvas over the graph view that collects its pointer and wheel input. Panning and
    // zooming always begin with a press or a wheel event on it, so those two are enough to wake the loop;
    // hovering does not move the graph and must not keep the loop awake.
    private attachInput(renderer: ObsidianRenderer): void {
        const inputEl = renderer.interactiveEl;
        if (!inputEl) {
            return;
        }
        inputEl.addEventListener('pointerdown', this.wake, { passive: true });
        inputEl.addEventListener('wheel', this.wake, { passive: true });
        this.inputEl = inputEl;
    }

    private detachInput(): void {
        if (!this.inputEl) {
            return;
        }
        this.inputEl.removeEventListener('pointerdown', this.wake);
        this.inputEl.removeEventListener('wheel', this.wake);
        this.inputEl = null;
    }

    
    // Make sure the animation loop is running and that the labels get synced with the graph.
    startLoop(): void {
        if (!this.currentRenderer) {
            return;
        }
        this.syncPending = true;

        // Draw the next frame. A frame that is already pending is reused, never stacked upon.
        this.scheduleTick();
    }

    // Make sure the loop is about to run: a pending frame or poll counts, and idle time is forgotten.
    private scheduleTick(): void {
        this.idleFrames = 0;
        if (this.animationFrameId !== null || this.pollTimer !== null || !this.currentRenderer) {
            return;
        }
        this.animationFrameId = requestAnimationFrame(this.tick);
    }

    // Stop the animation loop and drop any pending renderer lookup.
    private cancelPendingWork(): void {
        if (this.animationFrameId !== null) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }
        if (this.pollTimer !== null) {
            window.clearTimeout(this.pollTimer);
            this.pollTimer = null;
        }
        if (this.bindTimer !== null) {
            window.clearTimeout(this.bindTimer);
            this.bindTimer = null;
        }
    }


    // One step of the animation loop: keep the labels in step with the graph.
    private tick = (): void => {
        // This frame has run; whatever schedules the next one starts from a clean slate
        this.animationFrameId = null;
        this.pollTimer = null;

        const renderer = this.currentRenderer;
        if (!renderer) {
            return;
        }

        const now = performance.now();

        // Now and then, bring the labels in line with the links the graph shows at the moment. They change
        // with the filters, and whenever a local graph moves to another note. Only what differs is touched.
        if (this.syncPending || now - this.lastSync >= SYNC_INTERVAL_MS) {
            this.syncPending = false;
            this.lastSync = now;
            this.linkManager.syncLinks(renderer, renderer.links, this.settings);
        }

        // Move the arrows that need it; this reports whether anything was drawn.
        if (this.linkManager.update(renderer, this.settings)) {
            this.idleFrames = 0;
        } else {
            this.idleFrames++;
        }

        // Ask for the next frame while the graph is moving. Once it is still, look in occasionally instead:
        // the graph may start moving again, or show other links.
        if (this.idleFrames < IDLE_FRAMES) {
            this.animationFrameId = requestAnimationFrame(this.tick);
        } else {
            this.pollTimer = window.setTimeout(this.tick, IDLE_POLL_MS);
        }
    }

    private isObsidianRenderer(renderer: any): renderer is ObsidianRenderer {
        return renderer 
            && renderer.px 
            && renderer.px.stage 
            && typeof renderer.panX === 'number'
            && typeof renderer.panY === 'number'
            && typeof renderer.px.stage.addChild === 'function' 
            && typeof renderer.px.stage.removeChild === 'function'
            && Array.isArray(renderer.links);
    }

}

