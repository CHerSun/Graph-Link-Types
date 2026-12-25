# Graph Link Types for Obsidian

## Summary

> This is a fork of [Graph Link Types](https://github.com/natefrisch01/Graph-Link-Types), with thanks to its author, [@natefrisch01](https://github.com/natefrisch01), for the plugin.
> It exists to fix and extend a plugin worth keeping going; issues and pull requests are welcome here.

Graph Link Types is a plugin for Obsidian that shows the types of the links between notes in the graph view. It reads them through the Dataview API and draws them with PIXI.js, which gives a clearer picture of how a vault fits together.

## Sample Vault Display

![GraphLinkTypeDemo](https://github.com/natefrisch01/Graph-Link-Types/assets/44580969/2c45b1b8-00da-44ea-8c93-9a93d0b03fba)

## Usage

To use the Graph Link Types plugin, ensure the [Dataview](https://blacksmithgu.github.io/obsidian-dataview/) plugin is installed in Obsidian. Then, add metadata with internal links to your notes using Dataview's syntax. Graph Link Types will draw each such link as an arrow labelled with the property's name.

In your note, add metadata like this:

```markdown
---
related: [[Research Document]]
---
```

Or inline:

```markdown
related:: [[Research Document]]
```

Either way, the link to "Research Document" is drawn with "related" on it in the graph view.

Any internal link will do: a wikilink, with a heading, a block reference or an alias, or a Markdown link. A property may hold a list of them and gets one arrow for each. Obsidian decides which note a link points to, exactly as it does when you follow the link, so a name that several notes share resolves the way Obsidian resolves it. Links in the text of a note, outside any property, are left to Obsidian's own graph.

## Features

- Dynamically rendered link types in Obsidian's graph view.
- Custom text display for each link based on metadata.
- Links in any form Obsidian understands: wikilinks with headings, block references or aliases, and Markdown links.
- Links drawn as arrows, with their type running along the arrow.
- The links that touch the note under the pointer stand out; the others fade.
- Settings for line thickness, arrowhead size and brightness.
- Efficient updating and rendering using PIXI.js.

## How links are drawn

![A link that goes one way, two notes that link to each other with the same type, and two notes that link to each other with different types](docs/how-links-are-drawn.png)

- a link that goes one way is one arrow, with its label above it;
- two notes that link to each other with the *same* type (a `marriage` property on both, say) get one line with a head at each end, and one label;
- two notes that link to each other with *different* types get two lines, side by side. Each has an arrowhead that is only its outer half, so that it does not lie across the other line, and a label of its own beside it: one above the pair and one below. Their colour and their place tell the two apart.

Links are drawn one way whether Type Colors is on or off; only the colour differs: that of the link's type, or the colour of the text. An arrow starts and ends on the circles of its notes, touching them. A single arrow's line lies on Obsidian's own line; the two lines of a pair lie to either side of it. A label runs along its line, close beside it with a small gap, and never crosses a line. Every label reads from left to right; a vertical link reads upwards.

If Obsidian's own graph option "Arrows" is on as well, its small arrowheads appear underneath; turn it off if you want only these.

## Pointing at a note

![The same five notes twice: with no note pointed at, and with one pointed at, where its links stand out and the others fade](docs/pointing-at-a-note.png)

Obsidian fades everything that is not linked to the note under the pointer. The plugin's links do the same: those that touch the note stand out, the others fade. Only the strength changes, never the colour, and the fade eases in over half a second as Obsidian's own does.

## Settings

| Setting | What it does | Default |
| --- | --- | --- |
| **Type Names** | Show the type of each link as a label. | on |
| **Type Colors** | Colour each link's line and label by its type, and show a legend. Every type on the graph gets a colour of its own, kept readable on a dark or a light theme. | off |
| **Show Legend** | Show or hide that legend. | on |
| **Arrowheads** | Draw an arrowhead where each link points, whether Type Colors is on or not. Switched off, every link is a line. | on |
| **Line thickness** | How thick a link's line is, in pixels. | 3.0 |
| **Arrowhead size** | How large the arrowheads are, compared with their usual size. | 1.0 |
| **Brightness** | How strongly links are drawn, in percent, while no note is pointed at. | 80 |
| **Brightness while faded** | The same, while a note is pointed at that they do not touch. | 20 |
| **Brightness while bright** | The same, while they touch the note that is pointed at. | 170 |

The last five take a number, decimals included. Leave a field empty to use its default, which the empty field shows.

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md) for the short version of how.
