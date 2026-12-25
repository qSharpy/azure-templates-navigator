# Azure Templates Navigator: feature guide

Everything the extension (VS Code) and the plugin (IntelliJ IDEA and the other JetBrains IDEs) do for Azure Pipelines YAML, with
the shortcut for each. Both run the same engine, so a feature behaves the same in both IDEs. Only the place you find it differs.

The screenshots use the repository's [`samples/`](../samples) folder. Open it to try each feature as you read.

- [Shortcuts](#shortcuts)
- [Will this pipeline run?](#will-this-pipeline-run)
- [What did my changes break?](#what-did-my-changes-break) — only the problems your work added
- [Check in Azure DevOps](#check-in-azure-devops) — Azure compiles the pipelines your changes reach (opt-in)
- [A template's parameters](#a-templates-parameters)
- [Complete a template call in one go](#complete-a-template-call-in-one-go)
- [Problems and quick fixes](#problems-and-quick-fixes)
- [Who uses this template?](#who-uses-this-template) — Find Usages and **Call Hierarchy**
- [Outline of a pipeline](#outline-of-a-pipeline)
- [Template graph](#template-graph)
- [Dependencies](#dependencies)
- [Templates from other repositories](#templates-from-other-repositories)
- [Stats for template owners](#stats-for-template-owners)
- [Search templates](#search-templates)
- [Folders you don't trust yet](#folders-you-dont-trust-yet) — VS Code's Restricted Mode
- [Tips, help and feedback](#tips-help-and-feedback)
- [In a terminal or a pipeline](#in-a-terminal-or-a-pipeline)

## Shortcuts

These are the IDEs' default keymaps. Each one runs an IDE feature that the extension feeds, so a shortcut you've remapped in the IDE works here too.

| To | VS Code (macOS / Windows, Linux) | IntelliJ (macOS / Windows, Linux) |
|---|---|---|
| See a template's parameters | hover, or <kbd>⌘K</kbd> <kbd>⌘I</kbd> / <kbd>Ctrl+K</kbd> <kbd>Ctrl+I</kbd> | <kbd>F1</kbd> / <kbd>Ctrl+Q</kbd> (Quick Documentation) |
| Open the template | <kbd>⌘</kbd>-click or <kbd>F12</kbd> / <kbd>Ctrl</kbd>-click or <kbd>F12</kbd> | <kbd>⌘</kbd>-click or <kbd>⌘B</kbd> / <kbd>Ctrl</kbd>-click or <kbd>Ctrl+B</kbd>, or the gutter icon |
| Complete a path, a parameter or a value | <kbd>⌃Space</kbd> / <kbd>Ctrl+Space</kbd> | <kbd>⌃Space</kbd> / <kbd>Ctrl+Space</kbd> |
| Fix the problem at the cursor | <kbd>⌘.</kbd> / <kbd>Ctrl+.</kbd> | <kbd>⌥⏎</kbd> / <kbd>Alt+Enter</kbd> |
| Go to the next problem | <kbd>F8</kbd> | <kbd>F2</kbd> |
| List every problem | <kbd>⇧⌘M</kbd> / <kbd>Ctrl+Shift+M</kbd> (Problems) | <kbd>⌘6</kbd> / <kbd>Alt+6</kbd> (Problems) |
| Find who uses a template or parameter | <kbd>⇧⌥F12</kbd> / <kbd>Shift+Alt+F12</kbd> (Find All References), <kbd>⇧F12</kbd> to peek | <kbd>⌥F7</kbd> / <kbd>Alt+F7</kbd> (Find Usages), <kbd>⌥⌘F7</kbd> / <kbd>Ctrl+Alt+F7</kbd> (Show Usages popup) |
| **See the chain from pipeline to template** | <kbd>⇧⌥H</kbd> / <kbd>Shift+Alt+H</kbd> (Show Call Hierarchy) | <kbd>⌃⌥H</kbd> / <kbd>Ctrl+Alt+H</kbd> (Call Hierarchy) |
| Jump to a stage, job or step | <kbd>⇧⌘O</kbd> / <kbd>Ctrl+Shift+O</kbd> (Go to Symbol in Editor) | <kbd>⌘F12</kbd> / <kbd>Ctrl+F12</kbd> (File Structure) |
| Run any of the extension's commands | <kbd>⇧⌘P</kbd> / <kbd>Ctrl+Shift+P</kbd>, then type *Azure Templates* | <kbd>⇧⌘A</kbd> / <kbd>Ctrl+Shift+A</kbd> (Find Action), or *Tools → Azure Templates* |

## Will this pipeline run?

Every pipeline shows a verdict above its first line. It covers the pipeline and every template the pipeline reaches, so a broken
template shows up on each pipeline that uses it. Errors mean Azure DevOps rejects the run when it is queued. Warnings mean the run
starts but is likely to fail or misbehave.

Templates are checked with the values the pipeline passes them. A `${{ if }}` branch whose condition is false with those
values (literals at the call, values passed on through `${{ parameters.x }}`, defaults, members of `object` defaults) is
skipped, as Azure skips it. When the condition depends on something only known when the run is queued (a runtime parameter,
a variable), what the branch would break is a warning that names the branch, not an error.

Click the verdict to list the problems, each at the line in the pipeline that leads to it. *Check Pipeline Before Running* in
the editor's right-click menu does the same. The [Pipelines view](#the-pipelines-view) lists every pipeline in the workspace.

| VS Code | IntelliJ |
|---|---|
| ![The verdict above a pipeline in VS Code](images/vscode/pipelineVerdict.png) | ![The verdict above a pipeline in IntelliJ](images/intellij/pipelineVerdict.png) |
| ![Clicking the verdict lists the problems](images/vscode/checkPipeline.png) | ![The Pipelines tab](images/intellij/pipelinesTab.png) |
| ![The Pipelines view](images/vscode/pipelinesView.png) | |

**In the VS Code status bar** you see the same without opening anything: the errors or warnings your changes added, else how many
pipelines will fail, else *Pipelines OK*. Click it for the Pipelines view. To hide it, right-click the status bar and untick
*Azure Pipelines*.

## The Pipelines view

The **Pipelines** view (VS Code) or tab (IntelliJ) answers two questions, one under the other:

| Section | Question | What it lists |
|---|---|---|
| **My changes** | Did I break something? | Only the pipelines your work reaches, with the problems it added or fixed. *Check in Azure DevOps* comes first: click it to see if Azure accepts your changes |
| **All pipelines** | What is broken, whoever did it? | Every pipeline in the workspace, failing first, with all its problems. The ones your changes added say *new* |

Click a pipeline or a problem to open it (double-click in IntelliJ, where links take one click). In VS Code, the number on the
view's icon counts the errors *your changes* added.

**First time with Azure DevOps?** Click *Check in Azure DevOps*. You need the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli)
and to be signed in (`az login`); it tells you if one is missing. There is no configuration to write: your pipelines are found on
their own, also when the code is on GitHub. If they can't be, it asks you to
[paste a link to the pipeline](#code-on-github-pipelines-in-azure-devops).

## What did my changes break?

In a big repository, the Pipelines view may say that 8 of 12 pipelines will fail, and that was already true before you started.
After you change a template, you need to know whether *your* change added anything. **My changes** answers that. It compares the
workspace with the commit your work started from, including commits you have already pushed, uncommitted edits and unsaved
editors. The first section of the Pipelines view sums it up next to its name and lists:

- each pipeline your changes reach, with its new problems, the problems it no longer has (*fixed*) and the count already there
  before you started;
- the files you changed, with the problems each one added or fixed and how many pipelines use it;
- what your work is compared with.

A problem counts as new only if it wasn't there before. Moving lines around doesn't make an old problem new, and a problem in a
template that three pipelines use counts once in the totals. A file you rename shows its problems as fixed under the old name and
new under the new one.

![My changes in VS Code: a template parameter renamed, three pipelines with new errors](images/vscode/myChanges.png)

![My changes in IntelliJ: the same rename in the Pipelines tab](images/intellij/myChanges.png)

In the *All pipelines* section, problems your changes added say *new*, and so does the verdict above the pipeline:
*✗ Will fail when queued: 41 errors · +2 new since feature/story*. In IntelliJ, *Only My Changes* in the **Diagnostics** tab's
toolbar hides the problems that were already there. In VS Code, see *Quiet the Problems panel* below.

**Where your work started** is shown on the *Compared with* row. Git doesn't record which branch a branch came from, so it is a guess:

1. on `main` (or the default branch): your unpushed commits and uncommitted changes, compared with `origin/main`;
2. on a branch you created from another one (`git switch -c mywork` while on `feature/story`): where your branch splits from
   `feature/story`. This stays right after you rebase or merge `feature/story` in;
3. on a branch you checked out from the remote, or when there's no record of where it came from: where it splits from the
   default branch.

To compare with something else, click that row (or run *Compare My Changes With…*). The options are
*Automatic*, *Uncommitted changes only*, a recent branch, or any branch, tag or commit you type in. The choice is remembered for the branch
(in `git config branch.<name>.atnBase`), so the CLI and the other IDE use it too.

**Quiet the Problems panel** with `azure-templates-navigator.changes.dimExistingProblems` (VS Code) or *Show problems that were
already there before my changes as information* (IntelliJ settings). Errors and warnings that were already there at the base then
show as information, ending with *(already there at origin/main)*, so the Problems panel's errors and warnings are the ones your
changes added. The verdicts, the Pipelines view and the CLI keep the real severities. It is off by default.

Turn it off with `azure-templates-navigator.changes.enabled` (VS Code) or *Show what my changes added and fixed* in the
settings (IntelliJ). It needs a git repository and the `git` command.

## Check in Azure DevOps

atn's checks run on your machine and can be wrong. Azure DevOps itself can compile a pipeline without running it (the *preview*
API, the same as the pipeline editor's *Validate*). **Check in Azure DevOps** asks it to, for every pipeline your changes reach,
twice: at the commit your work started from, and with your changes. It then shows:

- whether each pipeline **compiles** or is **rejected**, and what it was at the base (in the tooltip);
- the problems Azure reports, at the line it gives, with the ones your changes added marked *new*: *✗ rejected (1 problem, 1
  new)* means your changes broke it;
- whether atn agrees: *atn agrees*, *atn found no error here* (please [report it](#tips-help-and-feedback)), or *atn reports
  errors Azure accepts*;
- **Expanded YAML changed (+12 −3)**: the whole pipeline as Azure expanded it, at the base and with your changes, in a diff
  editor. This shows what a template change really does to each pipeline that uses it.

Nothing is sent to a repository or compiled until you confirm.

**Start a check** with *Check in Azure DevOps*: the first row under *My changes* in the Pipelines view, or the button in the
view's title (VS Code) or toolbar (IntelliJ). The results stay under each pipeline until the next check, and say *out of date* once you edit something they
depend on. The verdict above each pipeline ends with the Azure result too.

**What it sends.** Azure only compiles what is on its server, so your changed YAML files (including unsaved editors) are first
pushed as one commit on top of the base, to a ref of their own: `refs/atn/preview/<you>/<branch>`. It is not a branch, so it
doesn't show in the branch list, start CI runs or open pull requests, and it is deleted after the check. The dialog lists the
organization, your account, each file and ref it pushes, and each pipeline it checks. *Always for this workspace* (VS Code) or
*Don't ask again* (IntelliJ) skips it next time. No run is queued.

**Signing in.** It uses the Azure CLI: run `az login` once, or click *Sign In* when it asks (VS Code) (add `--allow-no-subscriptions` if your account has no Azure
subscription). It finds your organization's tenant on its own and asks `az` for a token for that tenant, so you don't need a
personal access token. The token is kept in memory only. A token in `ATN_AZURE_TOKEN` is used instead when it is set (and
`SYSTEM_ACCESSTOKEN` in a pipeline, which hasn't been tried yet: the build service needs *Contribute* on the repository to push
the snapshot).

**What can be checked.** A pipeline is checked when an Azure DevOps pipeline uses that file, from an Azure Repos repository or
from a GitHub repository (through a GitHub service connection). A pipeline with no Azure DevOps pipeline, or whose origin is
neither on `dev.azure.com` nor on `github.com`, is listed as *not checked*, with the reason. Runtime parameters with no default
get the first allowed value, or one of their type.

### Code on GitHub, pipelines in Azure DevOps

The usual setup when the code has moved to GitHub but CI/CD still runs in Azure DevOps: the pipelines, their templates and any
shared templates repository (`type: github` with an `endpoint:`) are on GitHub, and only the pipeline definitions are in Azure
DevOps. All of it can be checked, with nothing to configure.

**How your pipelines are found.** A GitHub remote doesn't say which Azure DevOps organization runs its pipelines, so atn looks in
every organization you belong to, for pipelines that read this repository. The first time can take a while in a big
organization. The answer is remembered on your machine (`azure-connections.json` in the repository cache folder), for both IDEs
and the CLI.

**When they can't be found**, or more than one organization has some, you are asked where they run. Open the pipeline in Azure
DevOps, copy the address from your browser (`https://dev.azure.com/my-org/my-project/_build?definitionId=12`; a run's address
works too) and paste it. It is checked right away and remembered. *Connect to Azure DevOps…* changes it later: the plug icon on
the *Check in Azure DevOps* row or the view's `…` menu (VS Code), the toolbar (IntelliJ), or the Command Palette. Usual reasons
for not finding a pipeline:
- you can't see it in Azure DevOps with the account `az` is signed in with;
- it reads another repository, for example the original when yours is a fork;
- no Azure DevOps pipeline uses that YAML file.

**For a whole team or CI**, where searching isn't practical, name the organization once in `.azure-templates-navigator.json` at
the root of the repository and commit it. The project is optional and makes it faster:

```json
{
  "repositories": {
    "azureDevOpsOrganization": "my-org",
    "azureDevOpsProject": "my-project"
  }
}
```

The same two values are also IDE settings. A link you pasted wins over both.

**What is sent:**
- when only pipeline files changed in that repository, nothing is pushed: each changed file goes in the preview request, and
  Azure reads the rest of the repository at the base commit (which must be on GitHub);
- otherwise (a template changed, in the same repository or in a shared templates repository open in the workspace) the snapshot
  is pushed to `refs/atn/preview/<you>/<branch>` on GitHub **with your own git credentials** (your
  `origin` remote, so you need write access), and deleted afterwards. Azure DevOps reads it through the pipeline's service
  connection. A custom ref is not a branch: it starts no Azure Pipelines run and opens no pull request. The Azure DevOps token is never sent
  to GitHub. The dialog asks again before the first push to GitHub, even if you chose not to be asked for Azure Repos.

If a repository refuses the push (a branch policy, or no permission to create refs), the pipelines that need it say *couldn't
check* with the server's reason, and the others are still checked. No branch is created instead.

A change to a templates repository counts only when that repository is open too (a folder of the VS Code workspace, or a
module in IntelliJ), or with `atn validate --root app --root templates`. A clone next to the project that is only used to
resolve `@templates` is read, not pushed.

Azure's compile check covers what makes a run fail when it is queued: YAML, templates and their parameters, `dependsOn`,
expressions, tasks and environments. It doesn't check agent pools, variable groups, service connections or task inputs, and it
compiles each pipeline for a manual run, so `${{ if eq(variables['Build.Reason'], 'PullRequest') }}` branches aren't taken.

**What it doesn't do yet:**
- check every flow of a template (each `${{ if }}` branch, parameter values, the pipelines that don't use it yet): planned
  next;
- sign in with VS Code's own Microsoft account (only the Azure CLI or a token);
- check pipelines on GitHub Enterprise Server or Bitbucket;
- count changes in a templates repository that isn't open in the workspace;
- run in Azure Pipelines with `SYSTEM_ACCESSTOKEN`: it should work, but hasn't been tried.

Settings: `azure-templates-navigator.azure.keepSnapshots` (keep the refs after the check, to look at them) and
`azure.azPath` (VS Code), or *Check in Azure DevOps* in the settings (IntelliJ). In a terminal: [`atn validate`](reference.md#cli).

## A template's parameters

Hover a `template:` line (VS Code), or put the caret on it and press <kbd>F1</kbd> / <kbd>Ctrl+Q</kbd> (IntelliJ). You see every
parameter with its type, default and allowed values, and the required ones are marked. The same works on:

- a parameter you pass (`  env: prod`)
- `${{ parameters.x }}` inside a template
- `$(variable)` and `variables.x`: the value and the line that sets it

<kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click opens the template. In IntelliJ the gutter icon next to `template:` does too.

| VS Code | IntelliJ |
|---|---|
| ![Hover on a template call in VS Code](images/vscode/hoverParameters.png) | ![Quick Documentation on a template call in IntelliJ](images/intellij/hoverParameters.png) |
| ![Hover on a variable](images/vscode/hoverVariable.png) | |

## Complete a template call in one go

After `template:`, completion lists the templates in the workspace and in the repositories you declared. Picking one also
inserts a `parameters:` block with the template's required parameters. Press Tab to move between their values.

Under `parameters:`, completion offers the template's parameter names, required first, and then their allowed values. To insert
only the path, turn off `completion.requiredParameters`: in VS Code it's under *Settings → Azure Templates Navigator*, in IntelliJ
under *Settings → Tools → Azure Templates Navigator*.

It also completes names elsewhere:

| Where | What it offers |
|---|---|
| `${{ parameters.` | The file's parameters, with their type. Parameters are also offered right after `${{` |
| `$(`, `variables.` in `${{ }}` and `$[ ]` | Variables of the file, of the variable templates it includes and of the pipelines that use it, then the predefined ones people use most (`Build.SourceBranch`…) |
| `dependsOn:` | The other stages (or jobs) in the same list |

| VS Code | IntelliJ |
|---|---|
| ![Completing a template path in VS Code](images/vscode/completeRequired.gif) | ![Completing a template path in IntelliJ](images/intellij/completeRequired.gif) |

## Problems and quick fixes

Problems are reported as you type, on the line that causes them. Most have a quick fix: <kbd>⌘.</kbd> / <kbd>Ctrl+.</kbd> in
VS Code, <kbd>⌥⏎</kbd> / <kbd>Alt+Enter</kbd> in IntelliJ.

| Problem | Quick fix |
|---|---|
| Missing required parameter | Add it, or add every missing one |
| Unknown parameter ("did you mean …?") | Rename it, or remove it |
| Wrong type (`'yes'` for a `boolean`) | Replace it with the right literal |
| Value not in `values:` | Pick an allowed value |
| Parameter declared but never used | Remove the declaration |
| Parameter name in a different case than its declaration (`appId` for `appID`; Azure ignores the case, so this is information) | Change it to the declared name |
| Repository not downloaded | Fetch it |
| Template not found, unknown `@alias`, a GitHub or Bitbucket repository without `endpoint:`, a template of the wrong kind (steps where stages go), `dependsOn` on a stage or job that doesn't exist, an output variable that isn't set as an output | — |
| A template that includes itself, more than 100 YAML files in one pipeline, stages or jobs that depend on each other in a loop, a default that isn't of the parameter's type, an unknown function in `${{ }}` (with "did you mean …?") | — |

Every problem also has *Ignore '…' on this line* and *Ignore '…' in this file*, for one you know about and keep on purpose
(a parameter kept only so older callers don't break, say). They write a comment that names the problem's code:

```yaml
parameters:
# atn-ignore unused-param
- name: legacyAgentPool
  type: string
  default: ''
```

`# atn-ignore <code>, <code>` applies to the next line (or, at the end of a line, to that line), `# atn-ignore-file <code>` to
the whole file. The code is required, so a comment never hides more than it names. Ignored problems are left out of verdicts
too.

| VS Code | IntelliJ |
|---|---|
| ![A quick fix in VS Code](images/vscode/quickFixes.gif) | ![A quick fix in IntelliJ](images/intellij/quickFixes.png) |

## Who uses this template?

Check who calls a template before you change it.

- **"N usages · M pipelines"** above a template lists its call sites. Click it.
- **Find All References** (VS Code, <kbd>⇧⌥F12</kbd> / <kbd>Shift+Alt+F12</kbd>) and **Find Usages** (IntelliJ,
  <kbd>⌥F7</kbd> / <kbd>Alt+F7</kbd>) work on a template and on each of its parameters. On a parameter, you get the calls that pass it.
- **Call Hierarchy** shows the whole chain: which templates call this one, which pipelines call those, and so on up to every
  pipeline that reaches it. Use <kbd>⇧⌥H</kbd> / <kbd>Shift+Alt+H</kbd> in VS Code, <kbd>⌃⌥H</kbd> / <kbd>Ctrl+Alt+H</kbd> in
  IntelliJ. It also goes the other way, from a pipeline to everything it calls (the toggle at the top of the view).

| VS Code | IntelliJ |
|---|---|
| ![Find All References on a template in VS Code](images/vscode/findUsages.png) | ![Show Usages on a template in IntelliJ](images/intellij/findUsages.png) |
| ![Call Hierarchy in VS Code](images/vscode/callHierarchy.png) | ![Call Hierarchy in IntelliJ](images/intellij/callHierarchy.png) |

## Outline of a pipeline

The Outline (VS Code) and Structure view (IntelliJ) show a pipeline's resources, variables, stages, jobs, steps, template calls
and `${{ if }}` blocks. Use <kbd>⇧⌘O</kbd> / <kbd>Ctrl+Shift+O</kbd> (VS Code) or
<kbd>⌘F12</kbd> / <kbd>Ctrl+F12</kbd> (IntelliJ) to jump to one by typing its name.

| VS Code | IntelliJ |
|---|---|
| ![The Outline view in VS Code](images/vscode/outline.png) | ![The Structure popup in IntelliJ](images/intellij/structure.png) |

## Template graph

The graph draws the current file with its callers and callees, or the whole workspace.

- Bigger nodes are used more.
- Click a node to light up everything that reaches it and everything it calls.
- Filter to problems, to kinds of files, or to repositories.

In VS Code it is the *Template Graph* view in the Azure Templates sidebar; *Open Graph in Editor* gives it a full tab. In
IntelliJ it is the *Graph* tab of the Azure Templates tool window.

| VS Code | IntelliJ |
|---|---|
| ![The template graph in VS Code](images/vscode/templateGraph.png) | ![The Graph tab in IntelliJ](images/intellij/templateGraph.png) |

## Dependencies

**Dependencies** shows what the current file calls (with each template's folder and parameter count) and what calls it.

Every problem in the workspace, by file, is in VS Code's own Problems panel (<kbd>⇧⌘M</kbd> / <kbd>Ctrl+Shift+M</kbd>). IntelliJ's
only covers open files, so there the **Diagnostics** tab lists them.

| VS Code | IntelliJ |
|---|---|
| ![The Dependencies view in VS Code](images/vscode/dependencies.png) | ![The Dependencies tab in IntelliJ](images/intellij/dependencies.png) |
|  | ![The Diagnostics tab in IntelliJ](images/intellij/diagnostics.png) |

## Templates from other repositories

`template: x.yml@templates` works like a local template. The repository declared under `resources.repositories` is downloaded
into a shared cache with your normal git credentials, at the declared `ref`, and refreshed in the background. If you already
have it cloned next to your repository (`../<repo>`), that working copy is used instead, unpushed edits included.

The **Repositories** view (VS Code) or tab (IntelliJ) shows each repository's state, the commit it is on, and the templates you
use from it. Most repositories need no setup: the clone URL is worked out from `resources.repositories` and your own
origin, and the repository is fetched into a shared cache and refreshed in the background.

If a repository shows as *failed* or *unconfigured*, or your templates live in a folder rather than their own
repository, commit `.azure-templates-navigator.json` at the repository root. `urls` pins an alias's clone URL;
`localPaths` points an alias at a folder (relative to the file), which is then read as is, with no download. Everyone
gets the same mapping, in both IDEs and the `atn` CLI, and IDE settings override it. The
[reference](reference.md#templates-from-other-repositories) explains how clone URLs are worked out.

| VS Code | IntelliJ |
|---|---|
| ![The Repositories view in VS Code](images/vscode/otherRepositories.png) | ![The Repositories tab in IntelliJ](images/intellij/otherRepositories.png) |

## Stats for template owners

If your team publishes templates, the **Stats** view (VS Code) or tab (IntelliJ) shows:

- problems by type
- the most used and the most mis-called templates
- templates nothing in the workspace references
- counts per repository

Click a row to open the file, or use *Show in Graph* to see it in context.

| VS Code | IntelliJ |
|---|---|
| ![The Stats view in VS Code](images/vscode/stats.png) | ![The Stats tab in IntelliJ](images/intellij/stats.png) |

## Search templates

*Search Templates…* lists every template and pipeline with its parameters and how many files use it. *Search Template
Parameters…* (editor right-click menu) lists the parameters of the template at the cursor and jumps to one. In VS Code, run them
from the Command Palette. In IntelliJ, they are under *Tools → Azure Templates*.

![Search Templates in VS Code](images/vscode/searchTemplates.png)

## Folders you don't trust yet

When VS Code opens a folder in [Restricted Mode](https://code.visualstudio.com/docs/editor/workspace-trust), pipelines and
templates are still checked, and hover, completion, navigation, the graph and the verdicts work. What runs `git` or uses the
network waits until you trust the folder: *My changes*, downloading templates from other repositories (already downloaded ones
are used), and *Check in Azure DevOps*. The folder's `.azure-templates-navigator.json` is ignored too. Everything turns on by
itself once you trust it.

## Tips, help and feedback

To go through the features one at a time:

- **VS Code:** use the *Get Started* walkthrough. Open it from the *Help and Feedback* view in the Azure Templates sidebar, from
  *Azure Templates: Get Started*, or from *Help → Welcome → Walkthroughs*.
- **IntelliJ:** use *Help → Azure Templates Navigator Tips*, or *Get Started* under the bug button in the tool window header. The
  tips window stays open while you try each feature in the editor. The same tips also show up in *Help → Tip of the Day*.

After an update, both IDEs offer *What's New* once. The same menus also have *Report a Bug* (a GitHub issue with your versions
filled in), *Documentation* (this page) and *Show Log*.

| VS Code | IntelliJ |
|---|---|
| ![The Get Started walkthrough in VS Code](images/vscode/walkthrough.png) | ![The Help and Feedback menu in IntelliJ](images/intellij/helpMenu.png) |
| ![The Help and Feedback view in VS Code](images/vscode/helpAndFeedback.png) | |

## In a terminal or a pipeline

The `atn` binary behind both IDEs also runs on its own. `atn check` prints every pipeline's verdict and exits with 1 on errors,
and `--format azure` turns the problems into annotations on an Azure Pipelines run. `atn check --since origin/main` reports
and fails on only the problems that are new since `origin/main`, so a repository can gate pull requests before its existing
problems are fixed. `atn validate` asks Azure DevOps to compile the pipelines your changes reach (see [Check in Azure
DevOps](#check-in-azure-devops)). See the [CLI section of the
reference](reference.md#cli).

---

The screenshots are generated from `samples/`: `node test/screenshots/run.js` in `clients/vscode` for VS Code, and
`node scripts/screenshots/intellij.js` against the IDE that `./gradlew runIdeForScreenshots` starts in `clients/intellij`. The main README's GIFs come from
`node scripts/screenshots/readme.js`.
