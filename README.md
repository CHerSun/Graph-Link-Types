# Graph Link Types for Obsidian

## Summary

> NOTE: This fork isn't meant for public service. I'm just fixing things for myself for an abandoned Obsidian plugin. PRs are welcome though.
> I'm keeping original author info and sponsorship links.

Graph Link Types is a plugin for Obsidian.md that enhances the graph-view by rendering link types dynamically. This plugin leverages the Dataview API and PIXI.js to create a more informative and interactive graph experience. By displaying the types of links between notes, it provides a clearer understanding of the relationships within your Obsidian vault.

If you enjoy using GraphLinkTypes and want to support its development, consider [buying me a coffee](https://www.buymeacoffee.com/natefrisch)! Your support helps in maintaining the project and exploring new ideas in community-driven coding.

<img src="https://github.com/natefrisch01/Graph-Link-Types/assets/44580969/b0b78ff4-c3a6-4614-8a35-efc3d475d8bf" alt="drawing" width="100"/>

## Sample Vault Display

![GraphLinkTypeDemo](https://github.com/natefrisch01/Graph-Link-Types/assets/44580969/2c45b1b8-00da-44ea-8c93-9a93d0b03fba)

## Usage

To use the Graph Link Types plugin, ensure the [Dataview](https://blacksmithgu.github.io/obsidian-dataview/) plugin is installed in Obsidian. Then, simply add metadata with internal links to your notes using Dataview's syntax. Graph Link Types will render these links as text in the graph view.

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

GraphLinkTypes will display "related" on the link in the graph view.

## Features

- Dynamically rendered link types in Obsidian's graph view.
- Custom text display for each link based on metadata.
- Links drawn as arrows, so that the direction of a relationship is visible.
- Efficient updating and rendering using PIXI.js.

## Settings

- **Type Names**: show the type of each link as a label.
- **Type Colors**: colour each link's line and label by its type, and show a legend. Every type on the graph gets a colour of its own.
- **Show Legend**: show or hide that legend.
- **Arrowheads**: draw an arrowhead where each link points, whether or not colours are on. Without colours, the arrowheads sit on Obsidian's own link lines.
- **Half Arrowheads**: when two notes link to each other with *different* types, draw only the outer half of each arrowhead.

How a link is drawn:

- a link that goes one way is one arrow with one label;
- two notes that link to each other with the *same* type (a `marriage` property on both, say) are one line with an arrowhead at each end, and one label;
- two notes that link to each other with *different* types get two lines, side by side, each with its own arrowhead and its own label.

If Obsidian's own graph option "Arrows" is on as well, its small arrowheads appear underneath; turn it off if you want only these.

## Development and Contributions

Interested in contributing to the development of Graph Link Types? Check out the [Obsidian Sample Plugin](https://github.com/obsidianmd/obsidian-sample-plugin) for guidelines on how to develop a custom plugin for Obsidian.

## Milestone Goals

Stay updated with our progress and future plans by checking our [Milestone Goals](https://github.com/natefrisch01/Graph-Link-Types/milestones).
