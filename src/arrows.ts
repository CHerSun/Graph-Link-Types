import { LinkShape } from 'src/types';

// Where one link's arrow goes on the screen. Pure geometry, so that it can be checked without drawing anything.
// Everything is in pixels of the graph view.

export interface ArrowHead {
    // The tip, which lies on the line
    x: number;
    y: number;
    // The way the head points
    dx: number;
    dy: number;
    // Across the line, towards the side this link's own line is drawn on
    ax: number;
    ay: number;
    length: number;
    halfWidth: number;
    // Only the barb on that side is drawn
    half: boolean;
}

export interface ArrowGeometry {
    // This link's own line, when it has one (Type Colors); otherwise its heads sit on Obsidian's line
    line: { x1: number; y1: number; x2: number; y2: number } | null;
    heads: ArrowHead[];
    labelX: number;
    labelY: number;
}

export interface ArrowLayout {
    // The notes, in the graph's own coordinates
    sourceX: number;
    sourceY: number;
    targetX: number;
    targetY: number;
    scale: number;
    panX: number;
    panY: number;
    // The notes' radii on screen
    sourceRadius: number;
    targetRadius: number;
    shape: LinkShape;
    // Draw a line of this link's own, beside Obsidian's
    line: boolean;
    // Draw only the outer half of the head. For a link whose opposite number has another type.
    halfHead: boolean;
    // Which of the two places the label takes when its opposite number needs the other one
    labelAbove: boolean;
    labelHeight: number;
}

// Notes and labels grow with the square root of the zoom; the arrow does the same to stay in proportion.
const headLength = (zoom: number) => 9 * Math.sqrt(zoom);
const headHalfWidth = (zoom: number) => 3.5 * Math.sqrt(zoom);
const halfHeadHalfWidth = (zoom: number) => 4.5 * Math.sqrt(zoom);

export function layoutArrow(a: ArrowLayout): ArrowGeometry {
    const zoom = a.scale;
    const sx = a.sourceX * zoom + a.panX, sy = a.sourceY * zoom + a.panY;
    const tx = a.targetX * zoom + a.panX, ty = a.targetY * zoom + a.panY;
    const dx = tx - sx, dy = ty - sy;
    const length = Math.sqrt(dx * dx + dy * dy);
    // Along the link, from the source to the target; and across it, towards the side this direction's line goes
    const ux = length > 0 ? dx / length : 0, uy = length > 0 ? dy / length : 0;
    const nx = -uy, ny = ux;

    const geometry: ArrowGeometry = {
        line: null,
        heads: [],
        labelX: (sx + tx) / 2,
        // The label of a link whose opposite number has another type makes room for that one's label
        labelY: (sy + ty) / 2 + (a.shape === LinkShape.MutualDifferent ? (a.labelAbove ? -1 : 1) * (a.labelHeight / 2 + 5 * Math.sqrt(zoom)) : 0),
    };
    if (a.shape === LinkShape.None || a.shape === LinkShape.MutualSameHidden) return geometry;

    // Where the drawing starts and ends along the link: a little away from the notes
    const clearance = (a.line ? 1.5 : 1) * Math.sqrt(zoom);
    const from = a.sourceRadius + clearance, to = length - a.targetRadius - clearance;
    const bothEnds = a.shape === LinkShape.MutualSame;
    // A link with a line of its own has it beside Obsidian's line. The two lines of a pair with different
    // types are put further apart than a single line, so that they can be told apart.
    const offset = a.line ? (a.shape === LinkShape.MutualDifferent ? 3 : 1.5) * Math.sqrt(zoom) : 0;
    const ox = nx * offset, oy = ny * offset;

    // A head shrinks on a short link, and is left out when there is no room for it
    const headSize = Math.min(headLength(zoom), Math.max(0, (to - from) / (bothEnds ? 2.4 : 1.35)));
    const hasHead = headSize >= 2.5 * Math.sqrt(zoom);
    if (hasHead) {
        const half = a.halfHead && a.shape === LinkShape.MutualDifferent;
        const halfWidth = (half ? halfHeadHalfWidth : headHalfWidth)(zoom);
        // At the target, pointing at it
        geometry.heads.push({ x: sx + ux * to + ox, y: sy + uy * to + oy, dx: ux, dy: uy, ax: nx, ay: ny, length: headSize, halfWidth, half });
        if (bothEnds) {
            // ... and, when both notes link to each other with the same type, at the source as well
            geometry.heads.push({ x: sx + ux * from + ox, y: sy + uy * from + oy, dx: -ux, dy: -uy, ax: nx, ay: ny, length: headSize, halfWidth, half: false });
        }
    }

    if (a.line) {
        // A full head sits on the end of the line; a half head hangs on its side, so the line runs to the tip
        const keepsClearOfHead = hasHead && !geometry.heads[0].half ? headSize : 0;
        geometry.line = {
            x1: sx + ux * (from + (bothEnds ? headSize : 0)) + ox,
            y1: sy + uy * (from + (bothEnds ? headSize : 0)) + oy,
            x2: sx + ux * (to - keepsClearOfHead) + ox,
            y2: sy + uy * (to - keepsClearOfHead) + oy,
        };
    }
    return geometry;
}
