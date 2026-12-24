// The colours of link types, kept readable on the theme in use.

// Relative luminance as WCAG defines it: 0 for black, 1 for white.
export function luminance(color: number): number {
    const linear = (shift: number): number => {
        const channel = ((color >> shift) & 0xff) / 255;
        return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0);
}

// The least luminance a colour must have to stand out from a dark background: that of the palette's first
// colour, red. And the most it may have to stand out from a light one.
const DARKEST_ON_DARK = luminance(0xF44336);
const LIGHTEST_ON_LIGHT = 0.30;

function toHsl(color: number): { h: number; s: number; l: number } {
    const r = ((color >> 16) & 0xff) / 255;
    const g = ((color >> 8) & 0xff) / 255;
    const b = (color & 0xff) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) {
        return { h: 0, s: 0, l };
    }
    const s = d / (1 - Math.abs(2 * l - 1));
    let h: number;
    if (max === r) {
        h = ((g - b) / d) % 6;
    } else if (max === g) {
        h = (b - r) / d + 2;
    } else {
        h = (r - g) / d + 4;
    }
    return { h: (h * 60 + 360) % 360, s, l };
}

function fromHsl(h: number, s: number, l: number): number {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const channel = (value: number): number => Math.round((value + m) * 255);
    return (channel(r) << 16) | (channel(g) << 8) | channel(b);
}

// A type's colour on the theme in use. The palette runs from black to yellow, and a colour too dark for a
// dark background (or too light for a light one) gets lost on it. Such a colour is lightened, or darkened, to
// the edge of what reads there. Its hue and saturation stay, so it is still the same colour, only legible.
export function legibleColor(color: number, dark: boolean): number {
    const target = dark ? DARKEST_ON_DARK : LIGHTEST_ON_LIGHT;
    const has = luminance(color);
    if (dark ? has >= target : has <= target) {
        return color;
    }
    // Luminance rises with the lightness. Walk the lightness until the colour, rounded to whole channels,
    // has the target's luminance: the first one that is bright enough, or the last one that is dark enough.
    const { h, s } = toHsl(color);
    let low = 0;
    let high = 1;
    while (high - low > 1e-9) {
        const middle = (low + high) / 2;
        if (luminance(fromHsl(h, s, middle)) < target) {
            low = middle;
        } else {
            high = middle;
        }
    }
    return fromHsl(h, s, dark ? high : low);
}
