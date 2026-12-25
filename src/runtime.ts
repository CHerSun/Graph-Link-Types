// What Obsidian already has in hand while this plugin runs, taken as it is rather than shipped a second time.
// The packages these come from are there for the compiler only (see package.json).
import type { DataviewApi } from 'obsidian-dataview';

// The classes of PIXI that the plugin draws with. Obsidian loads its own PIXI for the graph view, as a plain
// script that leaves it as a global, and draws the graph with it. What the plugin adds to the graph is made
// from those same classes, so that it is always of a piece with the stage it goes on.
export type Pixi = Pick<typeof import('pixi.js'), 'Text' | 'TextStyle' | 'Graphics'>;

// Obsidian's PIXI, once the graph view has brought it in; before that, there is nothing to draw on anyway
export function obsidianPixi(): Pixi | null {
    const pixi = (globalThis as { PIXI?: Pixi }).PIXI;
    return pixi && typeof pixi.Graphics === 'function' ? pixi : null;
}

// The API of the Dataview plugin, which it publishes as a global for as long as it is enabled
export function dataviewApi(): DataviewApi | null {
    return (globalThis as { DataviewAPI?: DataviewApi }).DataviewAPI ?? null;
}
