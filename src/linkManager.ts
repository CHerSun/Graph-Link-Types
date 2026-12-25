
import { ObsidianRenderer, ObsidianLink, GltLink, GltLegendGraphic, LinkShape, GraphLinkTypesPluginSettings, ignorePointerEvents } from 'src/types';
import { layoutArrow, DEFAULT_ARROWHEAD_SIZE, DEFAULT_BRIGHTNESS, DEFAULT_LINE_THICKNESS } from 'src/arrows';
import type { ArrowGeometry } from 'src/arrows';
import { legibleColor } from 'src/colours';
import { getLinkpath } from 'obsidian';
import { obsidianPixi } from 'src/runtime';
import type { Pixi } from 'src/runtime';
import type { Graphics } from 'pixi.js';

// Percent-escapes off, as Obsidian takes them off a link, and the text brought to one Unicode form; text that
// is not escaped properly stays as it is.
function withoutEscapes(text: string): string {
    try {
        return decodeURI(text).trim().normalize('NFC');
    } catch {
        return text;
    }
}

export class LinkManager {
    linksMap: Map<string, GltLink>;
    private themeObserver: MutationObserver;
    private themeDebounceTimer: number | null = null;
    // Told when the theme turned over, since every colour is drawn again then and a frame is needed for that
    onThemeChanged?: () => void;
    // The note a link points at, as Obsidian resolves it: given the link's path and the note it stands in. Set
    // by the plugin, which has Obsidian's metadata cache.
    resolveLink: ((linkpath: string, sourcePath: string) => string | null) | null = null;
    // Pages fetched from Dataview during the current pass, so a note that links to many others costs one lookup.
    private pageCache: Map<string, object | null> = new Map<string, object | null>();
    // The view the labels were last drawn for; while it and a link's endpoints stay the same, that link is skipped
    private view = { panX: NaN, panY: NaN, scale: NaN, nodeScale: NaN };
    private drawnTextColor: string | undefined;
    // The theme the types' colours were last made legible for, and what each of them came to on it
    private drawnTheme: string | undefined;
    private shownColors: Map<number, number> = new Map<number, number>();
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
                this.onThemeChanged?.();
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

    // ---------------------------------------------------------------------------------------------
    // Keeping what is drawn in step with the links
    // ---------------------------------------------------------------------------------------------

    // Bring what is drawn in line with the links the graph shows right now: put up what appeared and take
    // down what went. Links that are still there keep what they have.
    syncLinks(renderer: ObsidianRenderer, currentLinks: ObsidianLink[], settings: GraphLinkTypesPluginSettings): void {
        if (!renderer.px || !renderer.px.stage) return;
        this.pageCache.clear();
        const currentKeys = new Set<string>();
        const settled = new Set<string>();
        for (const link of currentLinks) {
            // A broken link can have no source or target
            if (!link || !link.source || !link.target) continue;
            const key = this.generateKey(link.source.id, link.target.id);
            currentKeys.add(key);
            // A link that should draw but has nothing up went without PIXI when it appeared (see putUp): try again
            const known = this.linksMap.get(key);
            const shouldDrawButDoesNot = !!known && known.pixiText === null
                && known.shape !== LinkShape.None && known.shape !== LinkShape.MutualSameHidden;
            if (!known || shouldDrawButDoesNot) {
                if (!known) {
                    this.linksMap.set(key, {
                        obsidianLink: link,
                        // Look the type up once: it is the text of the label and the key into the legend
                        linkType: this.getMetadataKeyForLink(link.source.id, link.target.id),
                        shape: LinkShape.None,
                        colored: false,
                        pixiText: null,
                        pixiGraphics: null,
                        color: undefined,
                        sourceX: NaN, sourceY: NaN, targetX: NaN, targetY: NaN, // never drawn yet
                        sourceAlpha: 0, targetAlpha: 0,
                        fade: NaN,
                    });
                }
                // What a link looks like also depends on whether its opposite number is on the graph
                this.settle(renderer, key, settings, settled);
            }
        }
        this.linksMap.forEach((gltLink, key) => {
            if (!currentKeys.has(key)) {
                const { source, target } = gltLink.obsidianLink;
                const partnerKey = this.generateKey(target.id, source.id);
                this.takeDown(renderer, gltLink);
                this.linksMap.delete(key);
                // The opposite number, if any, is on its own now
                this.settle(renderer, partnerKey, settings, settled);
            }
        });
        this.pageCache.clear();
    }

    // Re-read the types of the links that start in one of the given pages (in every page if
    // "sources" is null), and redraw the ones whose type changed, together with their opposite numbers.
    refreshLinkTypes(renderer: ObsidianRenderer, sources: Set<string> | null, settings: GraphLinkTypesPluginSettings): void {
        if (!renderer.px || !renderer.px.stage) return;
        this.pageCache.clear();
        const changed = new Set<string>();
        this.linksMap.forEach((gltLink, key) => {
            const { source, target } = gltLink.obsidianLink;
            if (sources && !sources.has(source.id)) return;
            const linkType = this.getMetadataKeyForLink(source.id, target.id);
            if (linkType !== gltLink.linkType) {
                gltLink.linkType = linkType;
                changed.add(key);
            }
        });
        const settled = new Set<string>();
        for (const key of changed) {
            this.settle(renderer, key, settings, settled);
        }
        this.pageCache.clear();
    }

    // Decide afresh what a link looks like, and its opposite number if it has one, and rebuild both: each of
    // the two depends on the other. "settled" spares the partner a second rebuild.
    private settle(renderer: ObsidianRenderer, key: string, settings: GraphLinkTypesPluginSettings, settled: Set<string>): void {
        const gltLink = this.linksMap.get(key);
        if (!gltLink || settled.has(key)) return;
        const { source, target } = gltLink.obsidianLink;
        const pair: GltLink[] = [gltLink];
        if (source.id !== target.id) {
            const partner = this.linksMap.get(this.generateKey(target.id, source.id));
            if (partner) {
                pair.push(partner);
            }
        }
        for (const link of pair) {
            this.takeDown(renderer, link);
        }
        for (const link of pair) {
            link.shape = this.shapeOf(link);
            this.putUp(renderer, link, settings);
            settled.add(this.generateKey(link.obsidianLink.source.id, link.obsidianLink.target.id));
        }
    }

    // What a link looks like. Two notes that link to each other with one and the same type get a single line
    // and a single label; which of the two draws them must not depend on which of them the graph listed first.
    private shapeOf(gltLink: GltLink): LinkShape {
        if (gltLink.linkType === null) return LinkShape.None;
        const { source, target } = gltLink.obsidianLink;
        // A link from a note to itself has nowhere to be drawn
        if (source.id === target.id) return LinkShape.None;
        const partner = this.linksMap.get(this.generateKey(target.id, source.id));
        if (!partner || partner.linkType === null) return LinkShape.Single;
        if (partner.linkType !== gltLink.linkType) return LinkShape.MutualDifferent;
        return source.id < target.id ? LinkShape.MutualSame : LinkShape.MutualSameHidden;
    }

    // ---------------------------------------------------------------------------------------------
    // Putting things on the graph, and taking them off
    // ---------------------------------------------------------------------------------------------

    // Put a link's label and arrow on the graph
    private putUp(renderer: ObsidianRenderer, gltLink: GltLink, settings: GraphLinkTypesPluginSettings): void {
        if (gltLink.shape === LinkShape.None || gltLink.shape === LinkShape.MutualSameHidden || gltLink.linkType === null) return;
        const stage = renderer.px.stage;
        // Made from Obsidian's own PIXI, of which the stage is (see runtime.ts); without it, nothing goes up
        const pixi = obsidianPixi();
        if (!pixi) return;
        const { Text, TextStyle, Graphics } = pixi;

        // What goes up here has not been drawn yet, whatever the link looked like before
        gltLink.sourceX = NaN;
        gltLink.sourceY = NaN;
        gltLink.targetX = NaN;
        gltLink.targetY = NaN;
        gltLink.sourceAlpha = 0;
        gltLink.targetAlpha = 0;

        if (settings.tagColors) {
            gltLink.colored = true;
            gltLink.color = this.claimLegendEntry(renderer, gltLink.linkType, settings.tagLegend, pixi);
        }

        // Define the style for the text. With Type Colors the label takes the colour of its link.
        const textStyle = new TextStyle({
            fontFamily: 'Arial',
            fontSize: 36,
            fill: gltLink.colored ? this.shownColor(gltLink.color) : this.textColor
        });
        // Create new text node
        const text = new Text(gltLink.linkType, textStyle);
        text.zIndex = 1;
        text.anchor.set(0.5, 0.5);
        // Obsidian's stage is an interactive "static" container, and PIXI hands that mode down to everything
        // added to it. An object that merely contains the pointer then counts as a hit and ends the search,
        // so the note under a label never received the press and could not be clicked. Take no pointer events.
        ignorePointerEvents(text);
        stage.addChild(text);
        gltLink.pixiText = text;

        // The arrow: a line with a head at its end, drawn the same way whether it is coloured or not. Only
        // the colour differs: that of its type, or that of the text.
        const graphics = new Graphics();
        graphics.zIndex = 0;
        ignorePointerEvents(graphics); // see the label above
        stage.addChild(graphics);
        gltLink.pixiGraphics = graphics;
    }

    // Take a link's label and arrow off the graph, and give its colour back
    private takeDown(renderer: ObsidianRenderer, gltLink: GltLink): void {
        // Nothing is ever a child of "undefined", so a renderer without a stage removes nothing
        const stage = renderer.px ? renderer.px.stage : undefined;
        if (gltLink.pixiText) {
            if (gltLink.pixiText.parent === stage) {
                stage.removeChild(gltLink.pixiText);
                gltLink.pixiText.destroy();
            }
            gltLink.pixiText = null;
        }
        if (gltLink.pixiGraphics) {
            if (gltLink.pixiGraphics.parent === stage) {
                stage.removeChild(gltLink.pixiGraphics);
                gltLink.pixiGraphics.destroy();
            }
            gltLink.pixiGraphics = null;
        }
        if (gltLink.colored && gltLink.linkType !== null) {
            this.releaseLegendEntry(renderer, gltLink.linkType);
        }
        gltLink.colored = false;
        gltLink.color = undefined;
    }

    // The colour of a type, and its entry in the legend the first time the type is used
    private claimLegendEntry(renderer: ObsidianRenderer, linkType: string, legendVisible: boolean, pixi: Pixi): number {
        const existing = this.tagColors.get(linkType);
        if (existing) {
            existing.nUsing += 1;
            return existing.color;
        }
        // A colour that a type still on the graph has is not given to a second type
        let color = this.categoricalColors.find((candidate) => !this.colourInUse(candidate));
        if (color === undefined) {
            // Every colour is in use: go round again
            color = this.categoricalColors[this.currentTagColorIndex];
        }
        // Where to continue from once the palette has to be gone round again
        this.currentTagColorIndex = (this.categoricalColors.indexOf(color) + 1) % this.categoricalColors.length;

        // Create and add the label
        const { Text, Graphics } = pixi;
        const text = new Text(linkType, { fontFamily: 'Arial', fontSize: 14, fill: this.textColor });
        text.x = this.xOffset;
        ignorePointerEvents(text); // see putUp
        renderer.px.stage.addChild(text);

        const line = new Graphics();
        ignorePointerEvents(line); // see putUp
        renderer.px.stage.addChild(line);

        if (!legendVisible) {
            line.alpha = 0.0;
            text.alpha = 0.0;
        }
        this.tagColors.set(linkType, {
            color: color,
            legendText: text,
            legendGraphics: line,
            nUsing: 1, // this link is using it
        });
        this.layoutLegend();
        return color;
    }

    // Give back the colour of a type. Its legend entry goes once nothing uses it.
    private releaseLegendEntry(renderer: ObsidianRenderer, linkType: string): void {
        const legendGraphic = this.tagColors.get(linkType);
        if (!legendGraphic) return;
        legendGraphic.nUsing -= 1;
        if (legendGraphic.nUsing >= 1) return;
        // Nothing is ever a child of "undefined", so a renderer without a stage removes nothing
        const stage = renderer.px ? renderer.px.stage : undefined;
        if (legendGraphic.legendText.parent === stage) {
            stage.removeChild(legendGraphic.legendText);
            legendGraphic.legendText.destroy();
        }
        if (legendGraphic.legendGraphics.parent === stage) {
            stage.removeChild(legendGraphic.legendGraphics);
            legendGraphic.legendGraphics.destroy();
        }
        this.tagColors.delete(linkType);
        // The entries that remain close ranks
        this.layoutLegend();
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

    // The colour a type is shown in on the theme in use: its palette colour, unless that would get lost on
    // the background (see legibleColor). Worked out once per colour and theme.
    private shownColor(color: number | undefined): number {
        if (color === undefined) {
            return 0xFFFFFF;
        }
        let shown = this.shownColors.get(color);
        if (shown === undefined) {
            shown = legibleColor(color, this.currentTheme === 'theme-dark');
            this.shownColors.set(color, shown);
        }
        return shown;
    }

    // Stack the entries of the legend one under another from the top, and remember where the next one goes
    private layoutLegend(): void {
        this.yOffset = 5;
        this.tagColors.forEach((legendGraphic) => {
            // An entry that went with its stage when Obsidian destroyed it has nothing left to be placed, and
            // PIXI throws at the first property set on it
            if (legendGraphic.legendText.destroyed) {
                return;
            }
            const text = legendGraphic.legendText;
            const line = legendGraphic.legendGraphics;
            text.y = this.yOffset;
            // The line starts after the text, a little below it
            const lineStartX = this.xOffset + text.width + this.spaceBetweenTextAndLine;
            line.clear();
            line.lineStyle(2, this.shownColor(legendGraphic.color), 1);
            line.moveTo(lineStartX, this.yOffset + (this.lineHeight / 2));
            line.lineTo(lineStartX + this.lineLength, this.yOffset + (this.lineHeight / 2));
            this.yOffset += this.lineHeight;
        });
    }

    // Show or hide the legend that Type Colors draws on the graph
    setLegendVisible(visible: boolean): void {
        this.tagColors.forEach((legendGraphic) => {
            legendGraphic.legendText.alpha = visible ? 1 : 0;
            legendGraphic.legendGraphics.alpha = visible ? 1 : 0;
        });
    }

    // ---------------------------------------------------------------------------------------------
    // Drawing
    // ---------------------------------------------------------------------------------------------

    // Have every arrow redrawn on the next frame, whether or not anything moved
    invalidate(): void {
        this.dirty = true;
    }

    // Bring the arrows in step with the graph for this frame, and report whether any of them is still on its
    // way from one strength to another, so that the caller can ask for the frame that carries it further.
    // A link whose endpoints, label alpha and strength are what they were when it was last drawn costs a few
    // comparisons. Nothing is looked up by key and no string is built per link.
    update(renderer: ObsidianRenderer, settings: GraphLinkTypesPluginSettings): boolean {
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
        // The theme turned over: the colours are made legible for the new one, and the legend drawn again
        const themeChanged = this.currentTheme !== this.drawnTheme;
        if (themeChanged) {
            this.drawnTheme = this.currentTheme;
            this.shownColors.clear();
            this.layoutLegend();
        }
        const colorChanged = this.textColor !== this.drawnTextColor;
        if (colorChanged) {
            this.drawnTextColor = this.textColor;
            this.tagColors.forEach((legendGraphic) => {
                legendGraphic.legendText.style.fill = this.textColor;
            });
        }
        const redrawAll = this.dirty || viewChanged || colorChanged || themeChanged;
        this.dirty = false;

        // How strongly an arrow is drawn in each of its three states. Which one it is in follows from whether a
        // note is pointed at, and whether the arrow touches that note.
        const strength = this.strengths(settings);
        const pointedAt = this.pointedAt(renderer);
        // How strong the names of the notes are at this zoom, where the renderer tells it. That leaves the
        // fading of names out of it, which the arrow's own strength already has.
        const names = typeof renderer.textAlpha === 'number' ? Math.min(1, Math.max(0, renderer.textAlpha)) : undefined;
        const lineWidth = this.lineWidth(renderer, settings);

        let fading = false;
        this.linksMap.forEach((gltLink) => {
            const text = gltLink.pixiText;
            const graphics = gltLink.pixiGraphics;
            if (!text && !graphics) {
                return; // nothing is drawn for this link
            }
            const { source, target } = gltLink.obsidianLink;
            if (!source || !target) {
                return;
            }

            const wanted = pointedAt === null ? strength.normal
                : source.id === pointedAt || target.id === pointedAt ? strength.highlighted
                : strength.dimmed;
            // The strength this frame eases towards. It snaps to the one it should have at the end, so what
            // tells whether the arrow changed is not whether it is there, but whether it moved at all.
            const before = gltLink.fade;
            const fade = this.ease(before, wanted);
            gltLink.fade = fade;
            if (fade !== wanted) {
                fading = true;
            }

            const sourceText = source.text;
            const targetText = target.text;
            const sourceAlpha = sourceText ? sourceText.alpha : 0;
            const targetAlpha = targetText ? targetText.alpha : 0;
            if (!redrawAll && fade === before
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

            if (text) {
                text.scale.set(1 / (3 * renderer.nodeScale));
            }
            // The label is put and turned by the geometry, in the size it has on the screen just now
            const geometry = layoutArrow({
                sourceX: source.x,
                sourceY: source.y,
                targetX: target.x,
                targetY: target.y,
                scale: renderer.scale,
                panX: renderer.panX,
                panY: renderer.panY,
                sourceRadius: this.nodeRadius(source, renderer),
                targetRadius: this.nodeRadius(target, renderer),
                shape: gltLink.shape,
                heads: settings.showArrows,
                headScale: settings.arrowheadSize ?? DEFAULT_ARROWHEAD_SIZE,
                labelWidth: text ? text.width : 0,
                labelHeight: text ? text.height : 0,
                lineWidth,
            });

            if (text && text.parent === stage) {
                text.x = geometry.labelX;
                text.y = geometry.labelY;
                // Along its arrow
                text.rotation = geometry.labelRotation;
                if (colorChanged || themeChanged) {
                    text.style.fill = gltLink.colored ? this.shownColor(gltLink.color) : this.textColor;
                }
                if (!settings.tagNames) {
                    text.alpha = 0.0;
                } else {
                    // As strong as the names of the notes, times the arrow's own strength. Where the renderer does
                    // not tell how strong the names are, it is the stronger of the two; and where they are not
                    // shown at all, the label keeps 0.9: a note that shows no name gives nothing to fade with.
                    let shown: number;
                    if (names !== undefined) {
                        shown = names > 0 ? names : 0.9;
                    } else if (!sourceAlpha || !targetAlpha) {
                        shown = 0.9;
                    } else {
                        shown = Math.max(sourceAlpha, targetAlpha);
                    }
                    text.alpha = Math.min(1, shown * fade);
                }
            }

            if (graphics && graphics.parent === stage) {
                this.drawArrow(graphics, gltLink, geometry, fade, lineWidth);
            }
        });
        return fading;
    }

    // Draw a link's arrow: its heads, then its line. The strength is how strongly it is drawn just now.
    private drawArrow(graphics: Graphics, gltLink: GltLink, geometry: ArrowGeometry, strength: number, lineWidth: number): void {
        graphics.clear(); // Clear the previous drawing to prepare for the update
        const color = gltLink.colored ? this.shownColor(gltLink.color) : this.textColor;

        // The heads are filled and never outlined, so they are drawn before the line's style is set. An outline
        // would run past the tip of so narrow a triangle: a good 4 px with a mitered corner, and into the note.
        if (geometry.heads.length > 0) {
            // The heads are what tell the directions apart, so the line is drawn more faintly than they are
            graphics.beginFill(color, Math.min(1, (gltLink.colored ? 1 : 0.8) * strength));
            for (const head of geometry.heads) {
                // The middle of the head's base
                const baseX = head.x - head.dx * head.length, baseY = head.y - head.dy * head.length;
                graphics.moveTo(head.x, head.y); // The tip
                if (head.half) {
                    graphics.lineTo(baseX, baseY);
                    graphics.lineTo(baseX + head.ax * head.halfWidth, baseY + head.ay * head.halfWidth);
                } else {
                    graphics.lineTo(baseX + head.ax * head.halfWidth, baseY + head.ay * head.halfWidth);
                    graphics.lineTo(baseX - head.ax * head.halfWidth, baseY - head.ay * head.halfWidth);
                }
                graphics.closePath();
            }
            graphics.endFill();
        }

        if (geometry.line) {
            graphics.lineStyle(lineWidth, color, Math.min(1, 0.6 * strength));
            graphics.moveTo(geometry.line.x1, geometry.line.y1); // The note the link starts at
            graphics.lineTo(geometry.line.x2, geometry.line.y2); // Up to its head
        }
    }

    // How thick a line is across. It grows a little with the zoom, as labels do, and less than the arrowheads do.
    private lineWidth(renderer: ObsidianRenderer, settings: GraphLinkTypesPluginSettings): number {
        return (settings.lineThickness ?? DEFAULT_LINE_THICKNESS) / Math.sqrt(renderer.nodeScale);
    }

    // How strongly arrows are drawn in each of their three states, as factors of their own strength. A setting
    // left empty stands for its default.
    private strengths(settings: GraphLinkTypesPluginSettings): { normal: number; dimmed: number; highlighted: number } {
        const of = (value: number | undefined, fallback: number): number => (value ?? fallback) / 100;
        return {
            normal: of(settings.brightnessNormal, DEFAULT_BRIGHTNESS.normal),
            dimmed: of(settings.brightnessDimmed, DEFAULT_BRIGHTNESS.dimmed),
            highlighted: of(settings.brightnessHighlighted, DEFAULT_BRIGHTNESS.highlighted),
        };
    }

    // The note the pointer rests on, or the one being dragged, if there is one
    private pointedAt(renderer: ObsidianRenderer): string | null {
        if (typeof renderer.getHighlightNode !== 'function') return null;
        const node = renderer.getHighlightNode();
        return node && typeof node.id === 'string' ? node.id : null;
    }

    // A strength on its way to the one it should have: it covers a seventh of what is left each frame, as
    // Obsidian's own fades do, and snaps to it when nearly there. One never drawn starts as it should be.
    private ease(current: number, wanted: number): number {
        if (!(current >= 0)) return wanted;
        return Math.abs(wanted - current) < 0.004 ? wanted : current + (wanted - current) / 7;
    }

    // A note's radius on screen. Obsidian draws a note with a radius of 3·√(weight + 1) graph units, at least 8
    // and at most 30, times its node size setting, and scales notes with the square root of the zoom.
    private nodeRadius(node: ObsidianLink['source'], renderer: ObsidianRenderer): number {
        const size = typeof node.getSize === 'function'
            ? node.getSize()
            : Math.max(8, Math.min(Math.sqrt((node.weight || 0) + 1) * 3, 30));
        return size * renderer.nodeScale * renderer.scale;
    }



    // Remove all text nodes from the graph
    destroyMap(renderer: ObsidianRenderer): void {
        this.linksMap.forEach((gltLink) => {
            this.takeDown(renderer, gltLink);
        });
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

    // Get the metadata key for a link between two pages: the property through which the source links to the target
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
            if (value === null || value === undefined || value === '') continue;
            if (this.valueLinksTo(value, sourceId, targetId)) {
                return key;
            }
        }
        // No property of the source links it to the target, so there is no type to show
        return null;
    }

    // The links a string of text may hold, where Dataview leaves the text as it is: a wikilink and a Markdown
    // link. (A wikilink Dataview understood became an object, with its path apart.)
    private static readonly linksInText = /\[\[([^\]]+)\]\]|\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;

    // Whether a property's value links its note to the target note. Which note a link points at is Obsidian's
    // decision, made as it makes it for the same link in the same note: a name that several notes share resolves
    // as it does in Obsidian, and the forms a link may take are Obsidian's business rather than this plugin's.
    private valueLinksTo(value: unknown, sourceId: string, targetId: string): boolean {
        if (Array.isArray(value) || this.api?.isArray?.(value)) {
            // Dataview's own arrays are not always Arrays
            return Array.from(value as Iterable<unknown>).some((item) => this.valueLinksTo(item, sourceId, targetId));
        }
        // A link Dataview made of a wikilink. Its path is the note's own where Dataview found that note while
        // indexing; where the note was missing then, or has moved since, Obsidian resolves the path now
        if (typeof value === 'object' && value !== null && typeof (value as { path?: unknown }).path === 'string') {
            return this.pathPointsAt((value as { path: string }).path, sourceId, targetId);
        }
        if (typeof value === 'string') {
            // A pattern of its own, so that its place in the text is not shared between calls
            const pattern = new RegExp(LinkManager.linksInText);
            for (let match = pattern.exec(value); match !== null; match = pattern.exec(value)) {
                // The link as written, without the alias of a wikilink and without its heading or block
                const path = getLinkpath(withoutEscapes(match[1] ?? match[2]).split('|')[0]);
                if (this.pathPointsAt(path, sourceId, targetId)) {
                    return true;
                }
            }
        }
        return false;
    }

    // Whether a link's path points at the target note. Dataview resolved it already in the usual case; where it
    // did not, Obsidian says where it leads from the note it stands in.
    private pathPointsAt(path: string, sourceId: string, targetId: string): boolean {
        return path === targetId || this.resolveLink?.(path, sourceId) === targetId;
    }
}
