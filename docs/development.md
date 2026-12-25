# Development

## Architecture

It is built as **one engine with thin IDE shells**:

```
                 ┌─────────────────────────────────────────────┐
                 │  atn  (Go, single static binary, ~2.5 MB)   │
                 │  language server  +  CLI                    │
                 │  parsing · resolution · diagnostics ·       │
                 │  quick fixes · completion · tree · graph ·  │
                 │  repository download/cache                  │
                 └──────────────▲───────────────▲──────────────┘
                     LSP/stdio  │               │  LSP/stdio
          ┌─────────────────────┴──┐        ┌───┴────────────────────────┐
          │ clients/vscode         │        │ clients/intellij           │
          │ vscode-languageclient  │        │ LSP4IJ                     │
          │ tree views, commands   │        │ tool window, actions       │
          └──────────┬─────────────┘        └─────────────┬──────────────┘
                     └──── shared/webview (graph page, D3) ┘
```

All features — hover, go-to-definition, completion, diagnostics, quick fixes, the
dependency tree, the graph, cross-repository resolution — live in `server/`.
A feature is written once and appears in both IDEs and in the CLI. The clients
only start the binary, render the custom views, and map settings.

| Path | What |
|---|---|
| `server/` | Go module: `internal/pipeline` (YAML-aware line parsers), `internal/repos` (clone URLs, fetch, cache), `internal/engine` (index, resolution, all features), `internal/lsp` (JSON-RPC/LSP), `cmd/atn` (CLI) |
| `shared/webview/` | Graph page used by both IDEs (`window.atnHost` bridge in IntelliJ, `acquireVsCodeApi` in VS Code) |
| `clients/vscode/` | VS Code extension (publisher `bogdanbujor`, id `azure-templates-navigator`) |
| `clients/intellij/` | IntelliJ plugin (`com.bogdanbujor.azure-templates-navigator`) |
| `samples/` | Pipelines and templates used for manual testing and the VS Code E2E test |
| `scripts/build.sh` | Builds and tests everything |
| `VERSION` | Single version for server and both clients |

## Building

Requirements: Go ≥ 1.20, Node ≥ 18 (VS Code), JDK 17+ (IntelliJ; Gradle wrapper included).

```bash
scripts/build.sh dev             # atn for this machine only + copy assets into the VS Code client
scripts/build.sh test            # Go tests, VS Code E2E (downloads VS Code once), IntelliJ tests
scripts/build.sh server          # cross-compile atn → dist/bin/<platform>-<arch>/ and dist/release/atn-<platform>-<arch>
scripts/build.sh vscode          # dist/azure-templates-navigator-<v>.vsix, all binaries in one package
scripts/build.sh vscode-targets  # dist/azure-templates-navigator-<platform>-<v>.vsix, one per platform (smaller; recommended for the Marketplace)
scripts/build.sh intellij        # dist/azure-templates-intellij-<v>.zip (all binaries)
scripts/build.sh all
```

**Debugging.**

- **VS Code:** open `clients/vscode` and press F5. It uses the binary in `clients/vscode/bin/`, or set `azure-templates-navigator.server.path` to a `go build` output.
- **IntelliJ:** `cd clients/intellij && ./gradlew runIde`. Server logs appear in `idea.log` with the `[atn]` prefix.
- **Server only:** `go test ./...` in `server/`. `atn check --root samples` exercises nearly everything without an IDE.

## Releasing

Releases are published only by `.github/workflows/release.yml`, which runs when a `vX.Y.Z` tag is pushed. Nothing is published by hand.

1. Set `VERSION` to the new version. `build.sh` copies it into `package.json` and `gradle.properties`.
2. In `CHANGELOG.md`, give the release its heading, `## [X.Y.Z] — YYYY-MM-DD`. The workflow refuses a tag whose section is missing or still says `unreleased`, and uses the section as the GitHub release notes.
3. Commit, then `git tag vX.Y.Z && git push origin main vX.Y.Z`.

The workflow runs `scripts/build.sh test`, builds the six platform VSIXs and the IntelliJ zip, and publishes them to:

- the VS Code Marketplace
- Open VSX, only if the `OVSX_PAT` secret is set
- a GitHub release, with the VSIXs, the plugin zip and the `atn-*` CLI binaries
- the JetBrains Marketplace, which reviews each upload by hand, so it appears a day or two later

If a step fails, fix the problem and re-run the job. Every step before JetBrains skips work that is already done. The secrets it needs are listed at the top of the workflow file.

`scripts/build.sh vscode-targets` and `scripts/build.sh intellij` build the same packages locally, into `dist/`, if you want to try them before tagging.

Platforms: darwin-arm64, darwin-x64, linux-x64, linux-arm64, win32-x64, win32-arm64.
