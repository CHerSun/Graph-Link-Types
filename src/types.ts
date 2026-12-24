import { Text , Graphics}  from 'pixi.js';

// PIXI's typings expose `eventMode` only through a global type mixin, which this project's TypeScript setup
// does not pick up (it reports the property as missing). It does exist at runtime, so declare it here.
interface TakesNoPointerEvents {
    eventMode?: string;
}

// Have an object the plugin adds to the graph take no part in pointer events. Without this, every such
// object swallows presses that land on it (see LinkManager.initializeLinkText).
export function ignorePointerEvents(object: object): void {
    (object as TakesNoPointerEvents).eventMode = 'none';
}

export interface ObsidianRenderer {
    px: {
        stage: {
            sortableChildren: boolean;
            addChild: (child: any) => void;
            removeChild: (child: any) => void;
            children: any[];
        };
    };
    // The canvas Obsidian lays over the graph view; pointer and wheel input on the graph lands on it
    interactiveEl?: HTMLElement;
    links: any[];
    nodeScale: number;
    panX: number;
    panY: number;
    scale: number;
}

export interface ObsidianLink {
    source: {
        id: string;
        x: number;
        y: number;
        weight: number;
        text: {
            alpha: number;
        }
    };
    target: {
        id: string;
        x: number;
        y: number;
        weight: number;
        text: {
            alpha: number;
        }
    };
}

// Define the enum outside the class
export enum DataviewLinkType {
    WikiLink,
    MarkdownLink,
    String,
    Array,
    Other
}

// Define a numeric enum for link statuses
export enum LinkPair {
    None,
    First,
    Second,
}

export interface GltLink {
    obsidianLink: ObsidianLink;
    pairStatus: LinkPair;
    // Dataview property that links the source to the target; null when no property does
    linkType: string | null;
    pixiText: Text | null;
    pixiGraphics: Graphics | null;
    // Stroke colour of pixiGraphics when Type Colors is on
    color: number | undefined;
    // What the label was last drawn for; a link whose endpoints and label alphas still match is skipped
    sourceX: number | null;
    sourceY: number | null;
    targetX: number | null;
    targetY: number | null;
    sourceAlpha: number;
    targetAlpha: number;
}

export interface GltLegendGraphic {
    color: number;
    legendText: Text;
    legendGraphics: Graphics;
    nUsing: number;
}
