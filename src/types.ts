import type { Text, Graphics } from 'pixi.js';

// PIXI's typings expose `eventMode` only through a global type mixin, which this project's TypeScript setup
// does not pick up (it reports the property as missing). It does exist at runtime, so declare it here.
interface TakesNoPointerEvents {
    eventMode?: string;
}

// Have an object the plugin adds to the graph take no part in pointer events. Without this, every such
// object swallows presses that land on it (see LinkManager.putUp).
export function ignorePointerEvents(object: object): void {
    (object as TakesNoPointerEvents).eventMode = 'none';
}

export interface GraphLinkTypesPluginSettings {
    // Colour each link's line and label by its type, and show the legend
    tagColors: boolean;
    // Show the type names
    tagNames: boolean;
    // Show the legend that goes with Type Colors
    tagLegend: boolean;
    // Draw an arrowhead where each link points; without them, a link is drawn as a line
    showArrows: boolean;
    // The fields below are left empty for their defaults, which they show in their place
    // How thick a line is across, in pixels at zoom 1
    lineThickness?: number;
    // How large the arrowheads are, in times their usual size
    arrowheadSize?: number;
    // How strongly arrows are drawn, in percent: normally; faded, because a note is pointed at that they do not
    // touch; and bright, because they touch that note
    brightnessNormal?: number;
    brightnessDimmed?: number;
    brightnessHighlighted?: number;
}

// The settings that a number field stands for
export type NumericSetting = 'lineThickness' | 'arrowheadSize' | 'brightnessNormal' | 'brightnessDimmed' | 'brightnessHighlighted';

export interface ObsidianRenderer {
    px: {
        stage: {
            sortableChildren: boolean;
            addChild: (child: any) => void;
            removeChild: (child: any) => void;
            children: any[];
            // PIXI marks a container as destroyed
            destroyed: boolean;
        };
        // PIXI's renderer. It announces every frame just before drawing it.
        renderer?: {
            on(event: 'prerender', handler: () => void): unknown;
            off(event: 'prerender', handler: () => void): void;
        };
        // Draws one frame
        render?(): void;
    };
    links: any[];
    nodeScale: number;
    panX: number;
    panY: number;
    scale: number;
    // The note the pointer rests on, or the one being dragged, when there is one. Obsidian fades whatever is
    // not linked to it.
    getHighlightNode?(): { id: string } | null;
    // How visible the names of the notes are at this zoom, from 0 to 1
    textAlpha?: number;
}

// How the stage, as a PIXI container, says goodbye: it announces "destroyed" as Obsidian destroys it.
// (Kept apart from the stage above, whose shape stays comparable with a label's parent.)
export interface StageFarewell {
    once(event: 'destroyed', handler: () => void): unknown;
    off(event: 'destroyed', handler: () => void): void;
}

export type StageWithFarewell = ObsidianRenderer['px']['stage'] & StageFarewell;

interface GraphNode {
    id: string;
    x: number;
    y: number;
    weight: number;
    text: {
        alpha: number;
    };
    // Obsidian's own measure of the note, from which its radius follows
    getSize?: () => number;
}

export interface ObsidianLink {
    source: GraphNode;
    target: GraphNode;
}

// What a link looks like on the graph. That depends on whether the same two notes are linked the other way too.
export enum LinkShape {
    // The link has no type, or goes from a note to itself: nothing is drawn
    None,
    // One arrow from the source to the target, with a label
    Single,
    // Both notes link to each other with the same type: one line with a head at each end and one label,
    // drawn by this one of the two
    MutualSame,
    // The other link of such a pair: its opposite number draws for both
    MutualSameHidden,
    // Both notes link to each other with different types: each draws its own line and label
    MutualDifferent,
}

export interface GltLink {
    obsidianLink: ObsidianLink;
    // Dataview property that links the source to the target; null when no property does
    linkType: string | null;
    shape: LinkShape;
    // The line and the label take the colour of the link's type (Type Colors)
    colored: boolean;
    pixiText: Text | null;
    // The line, and the arrowheads
    pixiGraphics: Graphics | null;
    // Stroke colour of pixiGraphics when Type Colors is on
    color: number | undefined;
    // The strength the arrow is drawn at just now, as a factor of its own (see brightness in the settings).
    // It eases towards the strength it should have. NaN until it has been drawn once.
    fade: number;
    // What the arrow was last drawn for; a link whose endpoints and label alphas still match is skipped.
    // NaN until it has been drawn once.
    sourceX: number;
    sourceY: number;
    targetX: number;
    targetY: number;
    sourceAlpha: number;
    targetAlpha: number;
}

export interface GltLegendGraphic {
    color: number;
    legendText: Text;
    legendGraphics: Graphics;
    nUsing: number;
}
