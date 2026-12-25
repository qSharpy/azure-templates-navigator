<div align="center">

<img src="clients/vscode/logo.png" width="96" alt="">

# Azure Templates Navigator

**Know whether your Azure Pipelines YAML will run before you push it.**

Hover, validate, complete and navigate Azure Pipelines templates in VS Code and the JetBrains IDEs,<br>
including templates that live in other repositories.

[![VS Code Marketplace](https://img.shields.io/badge/VS_Code-Install-0078d4)](https://marketplace.visualstudio.com/items?itemName=bogdanbujor.azure-templates-navigator)
[![JetBrains Marketplace](https://img.shields.io/badge/JetBrains-Install-fe2857)](https://plugins.jetbrains.com/plugin/30272-azure-templates-navigator)
[![CI](https://github.com/qSharpy/azure-templates-navigator/actions/workflows/ci.yml/badge.svg)](https://github.com/qSharpy/azure-templates-navigator/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-3fb950)](LICENSE)

[Feature guide](docs/README.md) · [Reference](docs/reference.md) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/qSharpy/azure-templates-navigator/issues/new/choose)

</div>

![A pipeline that will fail when queued: a quick fix corrects a misspelled template parameter, and the verdict turns green](docs/images/readme/fixPipeline.gif)

A typo in a template parameter normally costs you a push, a queued run and an error page. Here it is an underline with a quick fix.

## Install

- **VS Code:** install [Azure Templates Navigator](https://marketplace.visualstudio.com/items?itemName=bogdanbujor.azure-templates-navigator) from the Marketplace, or run `code --install-extension bogdanbujor.azure-templates-navigator`.
- **IntelliJ IDEA and the other JetBrains IDEs:** install [Azure Templates Navigator](https://plugins.jetbrains.com/plugin/30272-azure-templates-navigator) from *Settings → Plugins → Marketplace*.
- **Terminal and CI:** download the `atn` binary from the [latest release](https://github.com/qSharpy/azure-templates-navigator/releases/latest).

Open a folder with pipeline YAML in it and the checks start. No Azure sign-in is needed. To try it without your own pipelines, clone this repository and open [`samples/`](samples).

## What it does

### Tells you if a pipeline will run

Every pipeline gets a verdict above its first line, covering the pipeline and every template it reaches. The **Pipelines** view lists them all, failing first.

- **Errors** make Azure reject the run: missing or unknown parameters, values that aren't allowed, templates that don't exist, `dependsOn` typos, template cycles.
- **Warnings** go wrong once it's running, such as an output variable that is always empty.

[Everything it checks →](docs/reference.md#what-the-checks-cover)

### Shows how your templates connect

![The template graph: one template's callers, then the whole workspace, then only the files with problems](docs/images/readme/graph.gif)

See who calls a template before you change it. Start from one file, go deeper, or draw the whole workspace and filter it down to the files with problems. *Find Usages* and *Call Hierarchy* give the same answers as lists.

### Writes the template call for you

![Completing a template path also adds its required parameters](docs/images/readme/complete.gif)

Pick a template path and its required parameters are filled in, ready to edit. Parameter names and allowed values complete too, and so do `${{ parameters.x }}`, `$(variables)` and `dependsOn`.

### Explains a template where you use it

![Hovering a template call shows its parameters, types and defaults](docs/images/vscode/hoverParameters.png)

Hover a `template:` line for its parameters, types, defaults and allowed values. <kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click opens it.

### Follows templates into other repositories

```yaml
resources:
  repositories:
    - repository: templates
      type: github            # or git (Azure Repos), githubenterprise, bitbucket
      name: my-org/pipeline-templates
steps:
  - template: build.yml@templates   # hover, completion and checks work here too
```

A clone next to your repository is used if there is one. Otherwise the repository is downloaded with your normal git setup. [How repositories are found →](docs/reference.md#templates-from-other-repositories)

### Shows what your changes broke

| VS Code | IntelliJ |
|---|---|
| ![My changes in VS Code](docs/images/vscode/myChanges.png) | ![My changes in IntelliJ](docs/images/intellij/myChanges.png) |

Rename a parameter in a shared template and **My changes** lists the pipelines you just broke, separate from the problems that were already there. When you want Azure's own answer, [Check in Azure DevOps](docs/README.md#check-in-azure-devops) (opt-in) has it compile those pipelines without running them.

## Works the same in JetBrains IDEs

| Pipelines | Template graph |
|---|---|
| ![The Pipelines tab in IntelliJ](docs/images/intellij/pipelinesTab.png) | ![The template graph in IntelliJ](docs/images/intellij/templateGraph.png) |

Both IDEs run the same engine, so they report the same problems. The [feature guide](docs/README.md) shows every feature in each IDE, with its shortcuts.

## In CI

The same checks run in a pipeline and annotate the run:

```yaml
- script: |
    curl -sSL -o atn https://github.com/qSharpy/azure-templates-navigator/releases/latest/download/atn-linux-x64
    chmod +x atn && ./atn check --format azure
  displayName: Validate pipeline templates
```

Add `--since origin/main` (with `fetchDepth: 0` on the checkout) to fail only on problems a pull request adds. [All commands and options →](docs/reference.md#cli)

## Learn more

| | |
|---|---|
| [Feature guide](docs/README.md) | Every feature, with screenshots from both IDEs and shortcuts |
| [Reference](docs/reference.md) | Checks, repositories, [settings](docs/reference.md#settings-identical-in-both-ides), [CLI](docs/reference.md#cli) |
| [Development](docs/development.md) | Architecture, building, debugging, releasing |

## Feedback

Found a bug, or a pipeline it gets wrong? [Open an issue](https://github.com/qSharpy/azure-templates-navigator/issues/new/choose), or use *Report a Bug* in the IDE, which fills in your versions. If it saves you a failed run, a rating on the [VS Code](https://marketplace.visualstudio.com/items?itemName=bogdanbujor.azure-templates-navigator&ssr=false#review-details) or [JetBrains](https://plugins.jetbrains.com/plugin/30272-azure-templates-navigator/reviews) marketplace helps other people find it.

[MIT licensed](LICENSE).
