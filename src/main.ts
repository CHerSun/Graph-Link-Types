import { Plugin, Notice , App, PluginSettingTab, Setting} from 'obsidian';
import { getAPI } from 'obsidian-dataview';
import { ObsidianRenderer, ObsidianLink} from 'src/types';
import { LinkManager } from 'src/linkManager';

export interface GraphLinkTypesPluginSettings {
    tagColors: boolean;
    tagNames: boolean;
    tagLegend: boolean;
}

const DEFAULT_SETTINGS: GraphLinkTypesPluginSettings = {
    tagColors: false, // By default, the feature is enabled
    tagNames: true,
    tagLegend: true,
};

// layout-change events come in bursts; one delayed lookup per burst is enough.
const RENDERER_BIND_DELAY = 250;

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
                    this.plugin.startUpdateLoop();
                }));
    
        new Setting(containerEl)
            .setName('Type Colors')
            .setDesc('Toggle to enable or disable link type colors in the graph view.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.tagColors)
                .onChange(async (value) => {
                    this.plugin.settings.tagColors = value;
                    await this.plugin.saveSettings();
                    this.plugin.startUpdateLoop();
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
                    this.plugin.startUpdateLoop();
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
                // Only start rendering if a graph view is already open.
                // Otherwise layout-change handler picks it up when one opens.
                if (this.currentRenderer) {
                    this.startUpdateLoop();
                }
            }));
            return;
        }

        this.linkManager.api = this.api;
        this.initEventHandlers();
    }

    // Called when the plugin is disabled or Obsidian quits: leave the graph as it was before the plugin loaded.
    onunload(): void {
        this.cancelPendingWork();
        this.linkManager.unload();
        if (this.currentRenderer) {
            this.linkManager.destroyMap(this.currentRenderer);
            this.currentRenderer = null;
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
        }));

        // @ts-ignore
        this.registerEvent(this.app.metadataCache.on("dataview:metadata-change", () => {
            if (this.indexReady) {
                this.handleLayoutChange();
            }
        }));
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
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
        if (this.bindTimer !== null) {
            window.clearTimeout(this.bindTimer);
        }
        this.bindTimer = window.setTimeout(() => {
            this.bindTimer = null;
            this.checkAndUpdateRenderer();
        }, RENDERER_BIND_DELAY);
    }

    checkAndUpdateRenderer(): void {
        const newRenderer = this.findRenderer();
        if (!newRenderer) {
            this.currentRenderer = null;
            this.cancelPendingWork();
            return;
        }
        newRenderer.px.stage.sortableChildren = true;
        this.currentRenderer = newRenderer;
        this.startUpdateLoop();
    }

    
    // Function to start the update loop for rendering.
    startUpdateLoop(verbosity: number = 0): void {
        if (!this.currentRenderer) {
            if (verbosity > 0) {
                new Notice('No valid graph renderer found.');
            }
            return;
        }
        const renderer : ObsidianRenderer = this.currentRenderer;
        // Remove existing text from the graph.
        this.linkManager.destroyMap(renderer);

        // Draw the next frame. A frame that is already pending is reused, never stacked upon.
        this.requestFrame();
    }

    // Schedule a frame unless one is already pending, so that a single animation loop is running at most.
    private requestFrame(): void {
        if (this.animationFrameId === null && this.currentRenderer) {
            this.animationFrameId = requestAnimationFrame(this.updatePositions);
        }
    }

    // Stop the animation loop and drop any pending renderer lookup.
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


    // Function to continuously update the positions of text objects.
    private updatePositions = (): void => {

        // Find the graph renderer in the workspace.
        if (!this.currentRenderer) {
            this.animationFrameId = null;
            return;
        }

        const renderer: ObsidianRenderer = this.currentRenderer;

        let updateMap = false;

        if (this.animationFrameId && this.animationFrameId % 10 == 0) {
            updateMap = true;
            // Update link manager with the current frame's links
            this.linkManager.removeLinks(renderer, renderer.links);
        }
        
        // For each link in the graph, update the position of its text.
        // Guard against null source/target — can happen with broken wikilinks
        renderer.links.forEach((link: ObsidianLink) => {
            if (!link || !link.source || !link.target) return;
            if (updateMap) {
                const key = this.linkManager.generateKey(link.source.id, link.target.id);
                if (!this.linkManager.linksMap.has(key)) {
                    this.linkManager.addLink(renderer, link, this.settings.tagColors, this.settings.tagLegend);
                }
            }
            this.linkManager.updateLinkText(renderer, link, this.settings.tagNames);
            if (this.settings.tagColors) {
                this.linkManager.updateLinkGraphics(renderer, link);
            }
        });

        // Continue updating positions in the next animation frame.
        this.animationFrameId = null;
        this.requestFrame();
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

