
import { ObsidianRenderer, ObsidianLink, LinkPair, GltLink, DataviewLinkType , GltLegendGraphic, ignorePointerEvents } from 'src/types';

import { Text, TextStyle , Graphics, Color}  from 'pixi.js';
// @ts-ignore
import extractLinks from 'markdown-link-extractor';


export class LinkManager {
    linksMap: Map<string, GltLink>;
    private themeObserver: MutationObserver;
    private themeDebounceTimer: number | null = null;
    // Pages fetched from Dataview during the current pass, so a note that links to many others costs one lookup.
    private pageCache: Map<string, object | null> = new Map<string, object | null>();
    // The view the labels were last drawn for; while it and a link's endpoints stay the same, that link is skipped
    private view = { panX: NaN, panY: NaN, scale: NaN, nodeScale: NaN };
    private drawnTextColor: string | undefined;
    private dirty = false;
    api: any = null;
    currentTheme : string;
    textColor : string;
    tagColors: Map<string, GltLegendGraphic>;
    categoricalColors: number[] = [
        0xF44336, // Red
        0x03A9F4, // Light Blue
        0xFF9800, // Orange
        0x9C27B0, // Purple
        0xCDDC39, // Lime
        0x3F51B5, // Indigo
        0xFFC107, // Amber
        0x00BCD4, // Cyan
        0xE91E63, // Pink
        0x4CAF50, // Green
        0xFF5722, // Deep Orange
        0x673AB7, // Deep Purple
        0x9E9E9E, // Grey
        0x2196F3, // Blue
        0x8BC34A, // Light Green
        0x795548, // Brown
        0x009688, // Teal
        0x607D8B, // Blue Grey
        0xFFEB3B, // Yellow
        0x000000  // Black for contrast
    ]

      
      currentTagColorIndex = 0;
      yOffset = 5; // To increment the y position for each legend item
      xOffset = 20;
      lineHeight = 17; // Height of each line in the legend
      lineLength = 40; // Width of the color line
      spaceBetweenTextAndLine = 1; // Space between the text and the start of the line


    constructor() {
        this.linksMap = new Map<string, GltLink>();
        this.tagColors = new Map<string, GltLegendGraphic>();

        // Detect changes to the theme.
        this.detectThemeChange();
    }

    generateKey(sourceId: string, targetId: string): string {
        return `${sourceId}-${targetId}`;
    }
    
    private detectThemeChange(): void {
        let lastTheme = '';
        let lastStyleSheetHref = '';

        const readThemeColors = () => {
            this.currentTheme = document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light';
            const currentStyleSheetHref = document.querySelector('link[rel="stylesheet"][href*="theme"]')?.getAttribute('href');
            if ((this.currentTheme && this.currentTheme !== lastTheme) || (currentStyleSheetHref !== lastStyleSheetHref)) {
                this.textColor = this.getComputedColorFromClass(this.currentTheme, '--text-normal');
                lastTheme = this.currentTheme;
                if (currentStyleSheetHref) {
                    lastStyleSheetHref = currentStyleSheetHref;
                }
            }
        };
        // Take the theme as it is right now: PIXI throws if a label is created before its colour is known.
        readThemeColors();

        const themeObserver = this.themeObserver = new MutationObserver(() => {
            if (this.themeDebounceTimer !== null) {
                clearTimeout(this.themeDebounceTimer);
            }
            this.themeDebounceTimer = window.setTimeout(readThemeColors, 100); // Debounce delay
        });

        themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        themeObserver.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    }

    // Stop watching the theme; called when the plugin is unloaded.
    unload(): void {
        this.themeObserver.disconnect();
        if (this.themeDebounceTimer !== null) {
            clearTimeout(this.themeDebounceTimer);
            this.themeDebounceTimer = null;
        }
    }
    
    private getComputedColorFromClass(className : string, cssVariable : string) : string {
        // Create a temporary element
        const tempElement = document.createElement('div');
    
        // Apply the class to the temporary element
        tempElement.classList.add(className);
        document.body.appendChild(tempElement);
    
        // Get the computed style of the temporary element
        const style = getComputedStyle(tempElement);
        const colorValue = style.getPropertyValue(cssVariable).trim();
    
        // Remove the temporary element
        document.body.removeChild(tempElement);

        // Check if the color is in HSL format
        if (colorValue.startsWith('hsl')) {
            // Return a default color based on some condition, e.g., current theme
            // This is a placeholder condition
            return document.body.classList.contains('theme-dark') ? '#b3b3b3' : '#5c5c5c';
        } else {
            // If it's not HSL, return the color as-is
            return colorValue;
        }
    }

    addLink(renderer: ObsidianRenderer, obLink: ObsidianLink, tagColors: boolean, tagLegend: boolean): void {
        const key = this.generateKey(obLink.source.id, obLink.target.id);
        const reverseKey = this.generateKey(obLink.target.id, obLink.source.id);
        const pairStatus = (obLink.source.id !== obLink.target.id) && this.linksMap.has(reverseKey) ? LinkPair.Second : LinkPair.None;
        // Look the type up once: it is the text of the label and the key into the legend
        const linkType = this.getMetadataKeyForLink(obLink.source.id, obLink.target.id);
        const line = tagColors ? this.initializeLinkGraphics(renderer, obLink, linkType, tagLegend) : null;
        const newLink: GltLink = {
            obsidianLink: obLink,
            pairStatus: pairStatus,
            linkType: linkType,
            pixiText: this.initializeLinkText(renderer, obLink, linkType, pairStatus),
            pixiGraphics: line ? line.graphics : null,
            color: line ? line.color : undefined,
            sourceX: NaN, sourceY: NaN, targetX: NaN, targetY: NaN, // never drawn yet
            sourceAlpha: 0, targetAlpha: 0,
        };

        this.linksMap.set(key, newLink);

        if ((obLink.source.id !== obLink.target.id) && this.linksMap.has(reverseKey)) {
            const reverseLink = this.linksMap.get(reverseKey);
            if (reverseLink) {
                reverseLink.pairStatus = LinkPair.First;
            }
        }
    }

    removeLink(renderer: ObsidianRenderer, link: ObsidianLink): void {
        const key = this.generateKey(link.source.id, link.target.id);
        const reverseKey = this.generateKey(link.target.id, link.source.id);

        const gltLink = this.linksMap.get(key);
        // Nothing is ever a child of "undefined", so a renderer without a stage removes nothing
        const stage = renderer.px ? renderer.px.stage : undefined;

        if (gltLink && gltLink.pixiText && gltLink.pixiText.parent === stage) {
            stage.removeChild(gltLink.pixiText);
            gltLink.pixiText.destroy();
        }

        if (gltLink && gltLink.pixiGraphics && gltLink.pixiGraphics.parent === stage) {
            stage.removeChild(gltLink.pixiGraphics);
            gltLink.pixiGraphics.destroy();
        }

        let colorKey = gltLink?.pixiText?.text?.replace(/\r?\n/g, "");
        if (colorKey) {
            if (this.tagColors.has(colorKey)) {
                const legendGraphic = this.tagColors.get(colorKey);
                if (legendGraphic) {
                    legendGraphic.nUsing -= 1;
                    if (legendGraphic.nUsing < 1) {
                        if (legendGraphic.legendText.parent === stage) {
                            stage.removeChild(legendGraphic.legendText);
                            legendGraphic.legendText.destroy();
                        }
                        if (legendGraphic.legendGraphics.parent === stage) {
                            stage.removeChild(legendGraphic.legendGraphics);
                            legendGraphic.legendGraphics.destroy();
                        }
                        this.tagColors.delete(colorKey);
                        // The entries that remain close ranks
                        this.layoutLegend();
                    }
                }
            }
        }

        this.linksMap.delete(key);

        const reverseLink = this.linksMap.get(reverseKey);
        if (reverseLink && reverseLink.pairStatus !== LinkPair.None) {
            reverseLink.pairStatus = LinkPair.None;
        }
    }

    // Bring the labels in line with the links the graph shows right now: add the ones that appeared
    // and take down the ones that went. Labels that are still wanted are left alone.
    syncLinks(renderer: ObsidianRenderer, currentLinks: ObsidianLink[], tagColors: boolean, tagLegend: boolean): void {
        if (!renderer.px || !renderer.px.stage) return;
        this.pageCache.clear();
        const currentKeys = new Set<string>();
        for (const link of currentLinks) {
            // A broken link can have no source or target
            if (!link || !link.source || !link.target) continue;
            const key = this.generateKey(link.source.id, link.target.id);
            currentKeys.add(key);
            if (!this.linksMap.has(key)) {
                this.addLink(renderer, link, tagColors, tagLegend);
            }
        }
        this.linksMap.forEach((gltLink, key) => {
            if (!currentKeys.has(key)) {
                this.removeLink(renderer, gltLink.obsidianLink);
            }
        });
        this.pageCache.clear();
    }

    // Re-read the types of the links that start in one of the given pages (in every page if
    // "sources" is null) and swap the label of the ones whose type changed.
    refreshLinkTypes(renderer: ObsidianRenderer, sources: Set<string> | null, tagColors: boolean, tagLegend: boolean): void {
        if (!renderer.px || !renderer.px.stage) return;
        this.pageCache.clear();
        const changed = new Set<string>();
        this.linksMap.forEach((gltLink, key) => {
            const { source, target } = gltLink.obsidianLink;
            if (sources && !sources.has(source.id)) return;
            if (this.getMetadataKeyForLink(source.id, target.id) !== gltLink.linkType) {
                changed.add(key);
            }
        });
        const done = new Set<string>();
        for (const key of changed) {
            if (done.has(key)) continue;
            const gltLink = this.linksMap.get(key);
            if (!gltLink) continue;
            const link = gltLink.obsidianLink;
            // The label of a mutual link is placed relative to its partner: redo both, in that order
            const partnerKey = this.generateKey(link.target.id, link.source.id);
            const partner = link.source.id !== link.target.id ? this.linksMap.get(partnerKey) : undefined;
            if (partner) {
                this.removeLink(renderer, partner.obsidianLink);
            }
            this.removeLink(renderer, link);
            if (partner) {
                this.addLink(renderer, partner.obsidianLink, tagColors, tagLegend);
                done.add(partnerKey);
            }
            this.addLink(renderer, link, tagColors, tagLegend);
            done.add(key);
        }
        this.pageCache.clear();
    }

    // Show or hide the legend that Type Colors draws on the graph
    setLegendVisible(visible: boolean): void {
        this.tagColors.forEach((legendGraphic) => {
            legendGraphic.legendText.alpha = visible ? 1 : 0;
            legendGraphic.legendGraphics.alpha = visible ? 1 : 0;
        });
    }

    // Whether a type on the graph is shown in this colour
    private colourInUse(color: number): boolean {
        for (const legendGraphic of this.tagColors.values()) {
            if (legendGraphic.color === color) {
                return true;
            }
        }
        return false;
    }

    // Stack the entries of the legend one under another from the top, and remember where the next one goes
    private layoutLegend(): void {
        this.yOffset = 5;
        this.tagColors.forEach((legendGraphic) => {
            legendGraphic.legendText.y = this.yOffset;
            // The line starts after the text
            const lineStartX = this.xOffset + legendGraphic.legendText.width + this.spaceBetweenTextAndLine;
            const line = legendGraphic.legendGraphics;
            line.clear();
            line.lineStyle(2, legendGraphic.color, 1);
            line.moveTo(lineStartX, this.yOffset + (this.lineHeight / 2)); // Start a little below the text
            line.lineTo(lineStartX + this.lineLength, this.yOffset + (this.lineHeight / 2)); // 40 pixels wide line
            this.yOffset += this.lineHeight;
        });
    }

    getLinkPairStatus(key: string): LinkPair {
        const link = this.linksMap.get(key);
        return link ? link.pairStatus : LinkPair.None;
    }

    // Have every label redrawn on the next frame, whether or not anything moved
    invalidate(): void {
        this.dirty = true;
    }

    // Bring the labels in step with the graph for this frame, and report whether anything was drawn.
    // A link whose endpoints and label alpha are what they were when it was last drawn costs a few
    // comparisons. Nothing is looked up by key and no string is built per link.
    update(renderer: ObsidianRenderer, tagNames: boolean): boolean {
        const stage = renderer.px ? renderer.px.stage : undefined;
        if (!stage) return false;

        const view = this.view;
        const viewChanged = renderer.panX !== view.panX || renderer.panY !== view.panY
            || renderer.scale !== view.scale || renderer.nodeScale !== view.nodeScale;
        if (viewChanged) {
            view.panX = renderer.panX;
            view.panY = renderer.panY;
            view.scale = renderer.scale;
            view.nodeScale = renderer.nodeScale;
        }
        const colorChanged = this.textColor !== this.drawnTextColor;
        if (colorChanged) {
            this.drawnTextColor = this.textColor;
            this.tagColors.forEach((legendGraphic) => {
                legendGraphic.legendText.style.fill = this.textColor;
            });
        }
        const redrawAll = this.dirty || viewChanged || colorChanged;
        this.dirty = false;

        let drawn = false;
        this.linksMap.forEach((gltLink) => {
            const text = gltLink.pixiText;
            const graphics = gltLink.pixiGraphics;
            if (!text && !graphics) {
                return; // the link has no type
            }
            const { source, target } = gltLink.obsidianLink;
            if (!source || !target) {
                return;
            }

            const sourceText = source.text;
            const targetText = target.text;
            const sourceAlpha = sourceText ? sourceText.alpha : 0;
            const targetAlpha = targetText ? targetText.alpha : 0;
            if (!redrawAll
                && gltLink.sourceX === source.x && gltLink.sourceY === source.y
                && gltLink.targetX === target.x && gltLink.targetY === target.y
                && gltLink.sourceAlpha === sourceAlpha && gltLink.targetAlpha === targetAlpha) {
                return; // drawn exactly like this already
            }
            gltLink.sourceX = source.x;
            gltLink.sourceY = source.y;
            gltLink.targetX = target.x;
            gltLink.targetY = target.y;
            gltLink.sourceAlpha = sourceAlpha;
            gltLink.targetAlpha = targetAlpha;
            drawn = true;

            if (text && text.parent === stage) {
                // The label sits half-way along the link
                text.x = (source.x + target.x) / 2 * renderer.scale + renderer.panX;
                text.y = (source.y + target.y) / 2 * renderer.scale + renderer.panY;
                text.scale.set(1 / (3 * renderer.nodeScale));
                if (colorChanged) {
                    text.style.fill = this.textColor;
                }
                if (!tagNames) {
                    text.alpha = 0.0;
                } else if (!sourceAlpha || !targetAlpha) {
                    text.alpha = 0.9; // a note that shows no label of its own gives nothing to fade with
                } else {
                    text.alpha = Math.max(sourceAlpha, targetAlpha);
                }
            }

            if (graphics && graphics.parent === stage) {
                this.drawLine(gltLink, renderer, graphics);
            }
        });
        return drawn;
    }

    // Draw the coloured line of a link: parallel to it, a little to the side
    private drawLine(gltLink: GltLink, renderer: ObsidianRenderer, graphics: Graphics): void {
        const { source, target } = gltLink.obsidianLink;
        let { nx, ny } = this.calculateNormal(source.x, source.y, target.x, target.y);
        let { px, py } = this.calculateParallel(source.x, source.y, target.x, target.y);

        nx *= 1.5*Math.sqrt(renderer.scale);
        ny *= 1.5*Math.sqrt(renderer.scale);

        px *= 8*Math.sqrt(renderer.scale);
        py *= 8*Math.sqrt(renderer.scale);

        let x1 = source.x * renderer.scale + renderer.panX;
        let y1 = source.y * renderer.scale + renderer.panY;
        let x2 = target.x * renderer.scale + renderer.panX;
        let y2 = target.y * renderer.scale + renderer.panY;
        x1 += nx + (source.weight/36+1) * px;
        x2 += nx - (target.weight/36+1) * px;
        y1 += ny + (source.weight/36+1) * py;
        y2 += ny - (target.weight/36+1) * py;

        graphics.clear(); // Clear the previous drawing to prepare for the update
        graphics.lineStyle(3/Math.sqrt(renderer.nodeScale), gltLink.color);
        graphics.alpha = .6;
        graphics.moveTo(x1, y1); // Move to the starting point of the line (source node)
        graphics.lineTo(x2, y2); // Draw the line to the ending point (target node)
    }

    // Create the label for a given link
    private initializeLinkText(renderer: ObsidianRenderer, link: ObsidianLink, linkType: string | null, pairStatus : LinkPair): Text | null {
        if (linkType === null) {
            return null;
        } //doesn't add if link is null
        let linkString: string = linkType;
        if (link.source.id === link.target.id) {
            linkString = "";
        }

        if (pairStatus === LinkPair.First) {
            linkString = linkString + "\n\n";
        } else if (pairStatus === LinkPair.Second) {
            linkString = "\n\n" + linkString;
        }

        // Define the style for the text
        const textStyle: TextStyle = new TextStyle({
            fontFamily: 'Arial',
            fontSize: 36,
            fill: this.textColor
        });
        // Create new text node
        const text: Text = new Text(linkString, textStyle);

        text.zIndex = 1;
        text.anchor.set(0.5, 0.5);
        // Obsidian's stage is an interactive "static" container, and PIXI hands that mode down to everything
        // added to it. An object that merely contains the pointer then counts as a hit and ends the search,
        // so the note under a label never received the press and could not be clicked. Take no pointer events.
        ignorePointerEvents(text);
        renderer.px.stage.addChild(text);

        return text
    }

    // Create the coloured line for a given link, together with the legend entry it needs
    private initializeLinkGraphics(renderer: ObsidianRenderer, link: ObsidianLink, linkType: string | null, tagLegend: boolean): { graphics: Graphics; color: number | undefined } | null {
        if (linkType === null) {
            return null;
        } //doesn't add if link is null

        let linkString: string = linkType;
        let color;

        if (link.source.id === link.target.id) {
            linkString = "";
        } else {
            if (!this.tagColors.has(linkString)) { // this tag is not in the map yet
                // A colour that a type still on the graph has is not given to a second type
                color = this.categoricalColors.find((candidate) => !this.colourInUse(candidate));
                if (color === undefined) {
                    // Every colour is in use: go round again
                    color = this.categoricalColors[this.currentTagColorIndex];
                }
                // Where to continue from once the palette has to be gone round again
                this.currentTagColorIndex = (this.categoricalColors.indexOf(color) + 1) % this.categoricalColors.length;

                // Create and add the label
                const textL = new Text(linkString, { fontFamily: 'Arial', fontSize: 14, fill: this.textColor });
                textL.x = this.xOffset;
                textL.y = this.yOffset;
                ignorePointerEvents(textL); // see initializeLinkText
                renderer.px.stage.addChild(textL);

                // Calculate the starting x-coordinate for the line, based on the text width
                const lineStartX = this.xOffset + textL.width + this.spaceBetweenTextAndLine;

                const graphicsL = new Graphics();
                ignorePointerEvents(graphicsL); // see initializeLinkText
                graphicsL.lineStyle(2, color, 1); // Assuming 'color' is in a PIXI-compatible format
                graphicsL.moveTo(lineStartX, this.yOffset + (this.lineHeight / 2)); // Start a little below the text
                graphicsL.lineTo(lineStartX + this.lineLength, this.yOffset + (this.lineHeight / 2)); // 40 pixels wide line
                renderer.px.stage.addChild(graphicsL);
                this.yOffset += this.lineHeight;

                if (!tagLegend) {
                    graphicsL.alpha = 0.0;
                    textL.alpha = 0.0;
                }
                const newLegendGraphic: GltLegendGraphic = {
                    color: color,
                    legendText: textL,
                    legendGraphics: graphicsL,
                    nUsing: 1, // this link is using it
                };

                this.tagColors.set(linkString, newLegendGraphic);
            } else {                              // this tag is in the map already
                const legendGraphic = this.tagColors.get(linkString)
                if (legendGraphic) {
                    color = legendGraphic?.color;
                    legendGraphic.nUsing += 1;
                } else {
                    color = 0xFFFFFF;
                }
            }
        }

        const graphics = new Graphics();
        ignorePointerEvents(graphics); // see initializeLinkText
        graphics.lineStyle(3/Math.sqrt(renderer.nodeScale), color)
        graphics.zIndex = 0;
        renderer.px.stage.addChild(graphics); // Add the line to the stage

        return { graphics: graphics, color: color };
    }

    // Utility function to extract the file path from a Markdown link
    private extractPathFromMarkdownLink(markdownLink: string | unknown): string {
        const links = extractLinks(markdownLink).links;
        // The package returns an array of links. Assuming you want the first link.
        return links.length > 0 ? links[0] : '';
    }

    // Method to determine the type of a value, now a class method
    private determineDataviewLinkType(value: any): DataviewLinkType {
        if (typeof value === 'object' && value !== null && 'path' in value) {
            return DataviewLinkType.WikiLink;
        } else if (typeof value === 'string' && value.includes('](')) {
            return DataviewLinkType.MarkdownLink;
        } else if (typeof value === 'string') {
            return DataviewLinkType.String;
        } else if (Array.isArray(value)) {
            return DataviewLinkType.Array;
        } else {
            return DataviewLinkType.Other;
        }
    }

    // Remove all text nodes from the graph
    destroyMap(renderer: ObsidianRenderer): void {
        if (this.linksMap.size > 0) {
            this.linksMap.forEach((gltLink, linkKey) => {
                this.removeLink(renderer, gltLink.obsidianLink)
            });
        }
        this.reset();
    }

    // Forget every label without touching the graph, for a renderer that is already gone
    reset(): void {
        this.linksMap.clear();
        this.tagColors.clear();
        this.yOffset = 5;
        this.currentTagColorIndex = 0;
        this.view = { panX: NaN, panY: NaN, scale: NaN, nodeScale: NaN };
        this.dirty = true;
    }

    // Get the metadata key for a link between two pages
    private getMetadataKeyForLink(sourceId: string, targetId: string): string | null {
        if (!this.api) return null;
        let sourcePage = this.pageCache.get(sourceId);
        if (sourcePage === undefined) {
            const page: object | null = this.api.page(sourceId) || null;
            this.pageCache.set(sourceId, page);
            sourcePage = page;
        }
        if (!sourcePage) return null;

        for (const [key, value] of Object.entries(sourcePage)) {
			// Skip empty values 
			if (value === null || value === undefined || value === '') {
            	continue;
        	}
            const valueType = this.determineDataviewLinkType(value);

            switch (valueType) {
                case DataviewLinkType.WikiLink:
                    // @ts-ignore
                    if (value.path === targetId) {
                        return key;
                    }
                    break;
                case DataviewLinkType.MarkdownLink:
                    if (this.extractPathFromMarkdownLink(value) === targetId) {
                        return key;
                    }
                    break;
                case DataviewLinkType.Array:
                    // @ts-ignore
                    for (const item of value) {
                        if (this.determineDataviewLinkType(item) === DataviewLinkType.WikiLink && item.path === targetId) {
                            return key;
                        }
                        if (this.determineDataviewLinkType(item) === DataviewLinkType.MarkdownLink && this.extractPathFromMarkdownLink(item) === targetId) {
                            return key;
                        }
                    }
                    break;
                default:
				    // We will continue to check other DataView properties
				    break;
            }
        }
        // If no DataView properties match, we consider that metadata key does not exist
        return null;
    }

    private calculateNormal(sourceX: number, sourceY: number, targetX: number, targetY: number): { nx: number; ny: number; } {
        // Calculate the direction vector D
        const dx = targetX - sourceX;
        const dy = targetY - sourceY;
    
        // Calculate the normal vector N by rotating D by 90 degrees
        let nx = -dy;
        let ny = dx;
    
        // Normalize the normal vector to get a unit vector
        const length = Math.sqrt(nx * nx + ny * ny);
        nx /= length; // Normalize the x component
        ny /= length; // Normalize the y component
    

        return { nx, ny };
    }
       
    private calculateParallel(sourceX: number, sourceY: number, targetX: number, targetY: number): { px: number; py: number; } {
        // Calculate the direction vector D from source to target
        const dx = targetX - sourceX;
        const dy = targetY - sourceY;
    
        // No need to rotate the vector for a parallel vector
    
        // Normalize the direction vector to get a unit vector
        const length = Math.sqrt(dx * dx + dy * dy);
        const px = dx / length; // Normalize the x component
        const py = dy / length; // Normalize the y component
    
        return { px, py };
    }
    
}
