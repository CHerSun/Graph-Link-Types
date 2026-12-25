# Contributing

Issues and pull requests are welcome. By contributing, you agree that your contributions are licensed under this repository's [MIT license](LICENSE).

The usual GitHub flow works well here:

1. Fork the repository and create a branch for your change.
2. Keep it small and focused: one change per pull request.
3. Explain in the pull request what it does and why.
4. Open the pull request against this repository.

Graph Link Types is an [Obsidian](https://obsidian.md) plugin written in TypeScript and bundled with esbuild. It needs the [Dataview](https://blacksmithgu.github.io/obsidian-dataview/) plugin at run time. `npm install` sets up a working copy, `npm run dev` builds it and watches for changes, and `npm run build` makes the release bundle.

The bundle is small because it ships no libraries. At run time the plugin takes the PIXI that Obsidian has loaded for its graph view, and talks to Dataview through the API that plugin publishes. `pixi.js` and `obsidian-dataview` are development dependencies, there for the compiler's types only. It is left unminified on purpose.

Releases are cut automatically from the commits on `main`, so commit messages follow the usual conventions: `fix:` releases a patch version, `feat:` a minor one, and a `BREAKING CHANGE:` footer a major one. Anything else, such as `docs:`, releases nothing.
