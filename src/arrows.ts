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
    // The link's own line; a link that draws nothing has none
    line: { x1: number; y1: number; x2: number; y2: number } | null;
    heads: ArrowHead[];
    // The label: where its centre goes, and the angle it is turned by. At 0 it reads from left to right; the
    // angle grows clockwise, as screen angles do.
    labelX: number;
    labelY: number;
    labelRotation: number;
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
    // The notes' radii on the screen, of the circles Obsidian draws for them: the arrow starts and ends on those
    sourceRadius: number;
    targetRadius: number;
    shape: LinkShape;
    // Draw the arrowheads
    heads: boolean;
    // How large the arrowheads are, in times their usual size
    headScale: number;
    // What the label measures on the screen
    labelWidth: number;
    labelHeight: number;
    // How thick the plugin draws a line of its own, across
    lineWidth: number;
}

// What an empty setting stands for.
// How thick a line is across, in pixels at zoom 1.
export const DEFAULT_LINE_THICKNESS = 3;
// How large the arrowheads are, in times the size they are drawn at.
export const DEFAULT_ARROWHEAD_SIZE = 1;
// How strongly an arrow is drawn, in percent of its strength: normally; faded, because a note is pointed at
// that it does not touch; and bright, because it touches that note.
export const DEFAULT_BRIGHTNESS = { normal: 100, dimmed: 20, highlighted: 170 };

// Notes and labels grow with the square root of the zoom; the arrow does the same to stay in proportion.
const headLength = (zoom: number, scale: number) => 9 * Math.sqrt(zoom) * scale;
const headHalfWidth = (zoom: number, scale: number) => 3.5 * Math.sqrt(zoom) * scale;
// A half head has half the area of a whole one, so it is made a little larger to carry the same weight
const halfHeadLength = (zoom: number, scale: number) => 10.5 * Math.sqrt(zoom) * scale;
const halfHeadHalfWidth = (zoom: number, scale: number) => 5.5 * Math.sqrt(zoom) * scale;
// Between a line and the label that runs along beside it
const labelGap = (zoom: number) => 3 * Math.sqrt(zoom);
// Between the ends of the arrow and a label that runs along it
const labelMargin = (zoom: number) => 2 * Math.sqrt(zoom);

// The angle of a line, turned so that text along it reads from left to right and never lies upside down.
// A vertical line reads upwards, whichever of its two angles it comes as.
function upright(angle: number): number {
    if (angle > Math.PI / 2) {
        angle -= Math.PI;
    } else if (angle <= -Math.PI / 2) {
        angle += Math.PI;
    }
    return angle === Math.PI / 2 ? -Math.PI / 2 : angle;
}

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
        labelY: (sy + ty) / 2,
        labelRotation: 0,
    };
    if (a.shape === LinkShape.None || a.shape === LinkShape.MutualSameHidden) return geometry;

    const bothEnds = a.shape === LinkShape.MutualSame;
    const apart = a.shape === LinkShape.MutualDifferent;

    // A link's own line lies on Obsidian's. Only the two lines of a pair with different types are put to either
    // side of it, so that they can be told apart: far enough to keep a gap of 3 px between them, however thick.
    const gap = 3 * Math.sqrt(zoom);
    const offset = apart ? Math.max(gap, (a.lineWidth + gap) / 2) : 0;
    const ox = nx * offset, oy = ny * offset;

    // Where two notes link to each other with different types, the head is only its outer half: a whole one
    // would lie across the other line. The flat side of that half runs along the inner edge of the line, the one
    // towards the other line of the pair, so that line and head make one shape with a straight inner edge.
    const half = apart;
    const inner = half ? a.lineWidth / 2 : 0;

    // How far in from the middle of a note a line meets the note's circle. A line that does not run through
    // the middle of the circle meets it a little further along.
    const meet = (radius: number, across: number): number => (across < radius ? Math.sqrt(radius * radius - across * across) : 0);
    // The drawing starts on the circle of its note and ends on the circle of the other
    const from = meet(a.sourceRadius, offset);
    const to = length - meet(a.targetRadius, offset);

    // A head shrinks on a short link, and is left out when there is no room for it
    const headSize = Math.min((apart ? halfHeadLength : headLength)(zoom, a.headScale), Math.max(0, (to - from) / (bothEnds ? 2.4 : 1.35)));
    const hasHead = a.heads && headSize >= 2.5 * Math.sqrt(zoom) * a.headScale;
    // The tip of a half head lies on the inner edge of its line, not on its middle, where the circle of the
    // note reaches a little further along
    const tip = to - (hasHead && half ? meet(a.targetRadius, Math.abs(offset - inner)) - meet(a.targetRadius, offset) : 0);
    if (hasHead) {
        // A half head reaches as far out over its line's outer edge as it did before its flat side was moved
        // to the inner one
        const halfWidth = half ? halfHeadHalfWidth(zoom, a.headScale) + inner : headHalfWidth(zoom, a.headScale);
        // At the target, pointing at it
        geometry.heads.push({ x: sx + ux * tip + nx * (offset - inner), y: sy + uy * tip + ny * (offset - inner), dx: ux, dy: uy, ax: nx, ay: ny, length: headSize, halfWidth, half });
        if (bothEnds) {
            // ... and, when both notes link to each other with the same type, at the source as well
            geometry.heads.push({ x: sx + ux * from + ox, y: sy + uy * from + oy, dx: -ux, dy: -uy, ax: nx, ay: ny, length: headSize, halfWidth, half: false });
        }
    }

    // A full head sits on the end of the line. A half head hangs on the side of it, and the line runs on into
    // the head, but stops while the head still covers the whole width of it: the end of a line is square, and
    // would show beside the head's point.
    const head = hasHead ? geometry.heads[0] : undefined;
    const stopsShortOfTheTip = !head ? 0
        : head.half ? Math.min(headSize, 1.3 * headSize * a.lineWidth / head.halfWidth)
        : headSize;
    geometry.line = {
        x1: sx + ux * (from + (bothEnds && hasHead ? headSize : 0)) + ox,
        y1: sy + uy * (from + (bothEnds && hasHead ? headSize : 0)) + oy,
        x2: sx + ux * (tip - stopsShortOfTheTip) + ox,
        y2: sy + uy * (tip - stopsShortOfTheTip) + oy,
    };

    // Which way the label reads along the line: from left to right, as text should. A label never lies upside
    // down, whoever it belongs to: text turned more than a quarter turn is hard to read. A vertical link reads upwards.
    const angle = Math.atan2(dy, dx);
    geometry.labelRotation = upright(angle);
    const rx = Math.cos(geometry.labelRotation), ry = Math.sin(geometry.labelRotation);
    // The top of the text, as a direction across the line
    const ax = ry, ay = -rx;

    // Which side of the line the label lies on: a pair's label on the far side of its own line, away from the
    // other one's; a single label above the text, as a caption. The gap starts at the edge of the line, which
    // covers that side's half of the link, so the label never crosses a line.
    const sideX = apart ? nx : ax, sideY = apart ? ny : ay;
    const lineBeforeTheLabel = offset === 0 || sideX * nx + sideY * ny > 0;
    const distance = (lineBeforeTheLabel ? offset + a.lineWidth / 2 : 0) + labelGap(zoom) + a.labelHeight / 2;

    // Where along the line: its middle, unless the label would reach into an arrowhead
    const middle = Math.max(from, (tip + from) / 2);
    const start = from + labelMargin(zoom) + (bothEnds && hasHead ? headSize : 0);
    const end = tip - labelMargin(zoom) - (hasHead ? headSize : 0);
    const along = end - start >= a.labelWidth
        ? Math.min(Math.max(middle, start + a.labelWidth / 2), end - a.labelWidth / 2)
        : middle;

    geometry.labelX = sx + ux * along + sideX * distance;
    geometry.labelY = sy + uy * along + sideY * distance;
    return geometry;
}
