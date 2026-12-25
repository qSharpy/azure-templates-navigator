'use strict';

// Azure Templates Navigator — VS Code client.
//
// This extension is a thin shell around the `atn` language server (server/
// in the monorepo). Every piece of logic — parsing, resolution, diagnostics,
// hover, completion, quick fixes, repository download, tree/graph data —
// lives in the server so the VS Code and IntelliJ plugins behave identically.
// This file only wires the server to VS Code UI.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const { LanguageClient, State } = require('vscode-languageclient/node');
const { DependencyTreeProvider, PipelinesTreeProvider, RepositoriesTreeProvider, StatsTreeProvider, FeedbackTreeProvider } = require('./src/views');
const { GraphViewProvider } = require('./src/graphView');
const { issueUrl, CHANGELOG_URL, REVIEW_URL, DOCS_URL } = require('./src/issue');

const SECTION = 'azure-templates-navigator';

/** @type {LanguageClient | undefined} */
let client;
/** @type {vscode.OutputChannel} */
let output;
/** atn/azureProgress notifications, for the running "Check in Azure DevOps". */
const azureProgress = new vscode.EventEmitter();

function serverPath(context) {
  const custom = vscode.workspace.getConfiguration(SECTION).get('server.path');
  if (custom) return custom;
  const exe = process.platform === 'win32' ? 'atn.exe' : 'atn';
  const target = `${process.platform}-${process.arch}`;
  const candidates = [
    path.join(context.extensionPath, 'bin', target, exe),
    path.join(context.extensionPath, 'bin', exe),
  ];
  return candidates.find(p => fs.existsSync(p)) || candidates[0];
}

/** Settings sent to the server — same shape the IntelliJ plugin sends. */
function serverSettings() {
  const c = vscode.workspace.getConfiguration(SECTION);
  return {
    requiredParameterColor: c.get('requiredParameterColor'),
    diagnostics: {
      enabled: c.get('diagnostics.enabled'),
      unusedParameters: c.get('diagnostics.unusedParameters'),
    },
    graph: { rootPath: c.get('graph.rootPath') },
    changes: {
      enabled: c.get('changes.enabled'),
      dimExistingProblems: c.get('changes.dimExistingProblems'),
    },
    azure: {
      keepSnapshots: c.get('azure.keepSnapshots'),
      azPath: c.get('azure.azPath'),
    },
    repositories: {
      autoFetch: c.get('repositories.autoFetch'),
      cacheDir: c.get('repositories.cacheDir'),
      refreshIntervalHours: c.get('repositories.refreshIntervalHours'),
      preferLocalClones: c.get('repositories.preferLocalClones'),
      urls: c.get('repositories.urls'),
      localPaths: c.get('repositories.localPaths'),
      azureDevOpsOrganization: c.get('repositories.azureDevOpsOrganization'),
      azureDevOpsProject: c.get('repositories.azureDevOpsProject'),
      githubEnterpriseHost: c.get('repositories.githubEnterpriseHost'),
      gitPath: c.get('repositories.gitPath'),
    },
  };
}

async function startClient(context, onServerChange) {
  const command = serverPath(context);
  if (!fs.existsSync(command)) {
    vscode.window.showErrorMessage(
      `Azure Templates Navigator: language server not found for ${process.platform}-${process.arch} (${command}).`);
    return;
  }
  try { fs.chmodSync(command, 0o755); } catch { /* read-only install */ }

  client = new LanguageClient(
    'azureTemplatesNavigator',
    'Azure Templates Navigator',
    { command, args: ['lsp'] },
    {
      documentSelector: [{ language: 'yaml' }, { pattern: '**/*.{yml,yaml}' }],
      outputChannel: output,
      // hovers quote the workspace's YAML, so only our own links may run
      markdown: { isTrusted: { enabledCommands: ['fetchRepository', 'openTemplate', 'searchParameters'].map(c => `${SECTION}.${c}`) }, supportHtml: true },
      middleware: {
        // Azure DevOps expansions shown in a diff (atn-azure:) are not
        // workspace files: the server never sees them.
        didOpen: (doc, next) => (doc.uri.scheme === 'atn-azure' ? undefined : next(doc)),
        didChange: (ev, next) => (ev.document.uri.scheme === 'atn-azure' ? undefined : next(ev)),
        didClose: (doc, next) => (doc.uri.scheme === 'atn-azure' ? undefined : next(doc)),
        // vscode-languageclient never sets supportThemeIcons, so `$(icon)` in
        // server hovers would render as literal text without this.
        async provideHover(document, position, token, next) {
          const hover = await next(document, position, token);
          for (const c of (hover && hover.contents) || []) {
            if (c instanceof vscode.MarkdownString) c.supportThemeIcons = true;
          }
          return hover;
        },
      },
      // a function: a restarted server gets what holds then
      initializationOptions: () => ({
        settings: serverSettings(),
        client: { commandLinks: true, commandPrefix: `${SECTION}.`, restricted: !vscode.workspace.isTrusted },
      }),
      synchronize: {
        fileEvents: vscode.workspace.createFileSystemWatcher('**/{*.yml,*.yaml,.azure-templates-navigator.json}'),
      },
    },
  );
  client.onNotification('atn/didChange', () => onServerChange());
  client.onNotification('atn/azureProgress', p => azureProgress.fire(p));
  await client.start();
}

/** False, with a way to trust the folder, in Restricted Mode. */
async function trusted(what) {
  if (vscode.workspace.isTrusted) return true;
  const manage = 'Manage Trust';
  const pick = await vscode.window.showInformationMessage(`${what} waits until you trust this folder.`, manage);
  if (pick === manage) await vscode.commands.executeCommand('workbench.trust.manage');
  return false;
}

/**
 * The status bar's verdict: what your changes added, else how many pipelines
 * will fail. Undefined where there are no pipelines.
 */
function statusOf({ reports, changes }) {
  const all = reports || [];
  if (!all.length) return undefined;
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const failing = all.filter(r => r.verdict === 'fail').length;
  const warned = all.filter(r => r.verdict === 'warn').length;
  const overall = failing ? `${failing} of ${count(all.length, 'pipeline')} will fail when queued`
    : warned ? `${warned} of ${count(all.length, 'pipeline')} may fail` : `No problems found in ${count(all.length, 'pipeline')}`;
  const c = changes && changes.available ? changes : { newErrors: 0, newWarnings: 0 };
  const added = [c.newErrors && count(c.newErrors, 'new error'), c.newWarnings && count(c.newWarnings, 'new warning')].filter(Boolean).join(', ');
  const text = c.newErrors ? `$(error) ${count(c.newErrors, 'new pipeline error')}`
    : c.newWarnings ? `$(warning) ${count(c.newWarnings, 'new pipeline warning')}`
      : failing ? `$(rocket) ${failing}/${all.length} pipelines will fail` : warned ? `$(rocket) ${warned}/${all.length} pipelines may fail` : '$(rocket) Pipelines OK';
  return { text, tooltip: `${added ? `Your changes: ${added}\n` : changes && changes.available ? 'Your changes: no new problems\n' : ''}${overall}\n\nClick to open the Pipelines view` };
}

/**
 * Once per version, the first time a workspace with pipelines or templates is
 * open (any YAML activates the extension): after an update, offer What's New; when no version was
 * recorded yet (a new install, or an update from 2.6 or older), offer the
 * walkthrough. Never awaited: the promise only settles when the
 * notification is dismissed.
 * @param {vscode.ExtensionContext} context
 * @param {(method: string) => Promise<any>} request
 */
async function announceVersion(context, request) {
  const version = context.extension.packageJSON.version;
  if (!version || context.globalState.get('lastVersion') === version) return;
  const info = await request('atn/info');
  const seen = context.globalState.get('lastVersion');
  if (!info || !info.files || seen === version) return;
  context.globalState.update('lastVersion', version);
  if (context.extensionMode === vscode.ExtensionMode.Test) return;
  const actions = seen ? ["What's New", 'Get Started'] : ['Get Started'];
  const message = seen
    ? `Azure Templates Navigator was updated to ${version}.`
    : `Azure Templates Navigator ${version}: Get Started shows what it can do, one feature at a time.`;
  vscode.window.showInformationMessage(message, ...actions).then(pick => {
    if (pick === 'Get Started') vscode.commands.executeCommand(`${SECTION}.getStarted`);
    else if (pick === "What's New") vscode.commands.executeCommand(`${SECTION}.whatsNew`);
  });
}

/**
 * Called once when the extension is first activated.
 * @param {vscode.ExtensionContext} context
 */
async function activate(context) {
  output = vscode.window.createOutputChannel('Azure Templates Navigator');
  context.subscriptions.push(output);

  const request = async (method, params) => {
    if (!client || client.state !== State.Running) return undefined;
    try {
      return await client.sendRequest(method, params || {});
    } catch (err) {
      output.appendLine(`[${method}] ${err && err.message}`);
      return undefined;
    }
  };
  const execute = (command, args) => request('workspace/executeCommand', { command, arguments: args || [] });

  const tree = new DependencyTreeProvider(request);
  const pipelines = new PipelinesTreeProvider(request);
  const repositories = new RepositoriesTreeProvider(request);
  const stats = new StatsTreeProvider(request);
  const graph = new GraphViewProvider(context, request);

  let pending;
  const refreshViews = () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      tree.refresh();
      pipelines.refresh();
      // a hidden view loads nothing, but the badge and the status bar show its summary
      if (!pipelinesView.visible) pipelines.load();
      repositories.refresh();
      stats.refresh();
      graph.refresh();
    }, 250);
  };

  const treeView = vscode.window.createTreeView(`${SECTION}.templateTree`, { treeDataProvider: tree, showCollapseAll: true });
  const pipelinesView = vscode.window.createTreeView(`${SECTION}.pipelinesView`, { treeDataProvider: pipelines, showCollapseAll: true });
  const repoView = vscode.window.createTreeView(`${SECTION}.repositoriesView`, { treeDataProvider: repositories });
  const statsView = vscode.window.createTreeView(`${SECTION}.statsView`, { treeDataProvider: stats, showCollapseAll: true });
  const status = vscode.window.createStatusBarItem(`${SECTION}.status`, vscode.StatusBarAlignment.Left, 0);
  status.name = 'Azure Pipelines';
  status.command = `${SECTION}.pipelinesView.focus`;
  context.subscriptions.push(status);
  // Next to the view title: "2 of 7 will fail". The badge counts the errors
  // your changes added, so it stays quiet about older ones.
  pipelines.onSummary = ({ reports, changes }) => {
    const all = reports || [];
    const failing = all.filter(r => r.verdict === 'fail').length;
    const warned = all.filter(r => r.verdict === 'warn').length;
    pipelinesView.description = failing ? `${failing} of ${all.length} will fail` : warned ? `${warned} of ${all.length} may fail` : all.length ? `all ${all.length} OK` : '';
    const n = changes && changes.available ? changes.newErrors : 0;
    pipelinesView.badge = n ? { value: n, tooltip: `${n} new error${n === 1 ? '' : 's'} from your changes` } : undefined;
    const s = statusOf({ reports, changes });
    if (s) {
      status.text = s.text;
      status.tooltip = s.tooltip;
      status.show();
    } else {
      status.hide();
    }
  };
  tree.onTitle = title => { treeView.description = title; };
  context.subscriptions.push(vscode.window.registerTreeDataProvider(`${SECTION}.feedbackView`, new FeedbackTreeProvider()));
  context.subscriptions.push(treeView, pipelinesView, repoView, statsView,
    vscode.window.registerWebviewViewProvider(`${SECTION}.graphView`, graph, { webviewOptions: { retainContextWhenHidden: true } }));

  const onEditor = editor => {
    const doc = editor && editor.document;
    if (doc && doc.uri.scheme === 'file' && /\.ya?ml$/i.test(doc.fileName)) {
      tree.setFile(doc.uri);
      graph.setFile(doc.uri);
    }
  };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(onEditor));

  // ── Commands ────────────────────────────────────────────────────────────
  const openFile = async (filePath, { beside = false, line } = {}) => {
    if (!filePath) return;
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    const editor = await vscode.window.showTextDocument(doc, beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active);
    if (typeof line === 'number' && line > 0) {
      const pos = new vscode.Position(line, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }
  };
  const nodeArg = a => (a && (a.node || a.row)) || a || {};
  // Expanded pipelines from Azure DevOps, served to the diff editor.
  const expansions = new Map();
  let expansionSeq = 0;
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('atn-azure', {
    provideTextDocumentContent: uri => expansions.get(uri.path) || '',
  }));

  // A plan or connection that failed, with the way to fix it.
  const azureProblem = async ({ error, need, command, repo, candidates }) => {
    if (need === 'organization') return commands.connectAzure({ repo, candidates, reason: error, check: true });
    const install = 'Install Azure CLI', signIn = 'Sign In', log = 'Show Log';
    const text = need === 'cli' ? 'Checking in Azure DevOps signs you in with the Azure CLI (az), which isn\'t installed. Install it, restart VS Code, then check again.'
      : need === 'signIn' ? 'Sign in to Azure DevOps to check your pipelines.' : `Can't check in Azure DevOps: ${error}`;
    if (need) output.appendLine(`[azure] ${error}`);
    const pick = await vscode.window.showErrorMessage(text, ...(need === 'cli' ? [install] : need === 'signIn' ? [signIn] : []), log);
    if (pick === log) output.show();
    if (pick === install) await vscode.env.openExternal(vscode.Uri.parse('https://learn.microsoft.com/cli/azure/install-azure-cli'));
    if (pick === signIn) {
      const az = vscode.workspace.getConfiguration(SECTION).get('azure.azPath');
      const terminal = vscode.window.createTerminal('Azure DevOps sign-in');
      terminal.show();
      // a path with spaces needs quotes, and PowerShell a call operator for them
      const quoted = /pwsh|powershell/i.test(vscode.env.shell) ? `& "${az}"` : `"${az}"`;
      terminal.sendText(az ? command.replace(/^az\b/, () => quoted) : command);
      const again = await vscode.window.showInformationMessage('Finish signing in (in your browser or the terminal), then check again.', 'Check Again');
      if (again) return commands.checkInAzure();
    }
  };

  const commands = {
    openTemplate: (a = {}) => openFile(a.filePath, { beside: !!a.beside, line: a.line }),
    openTemplateBeside: a => openFile(nodeArg(a).filePath, { beside: true }),
    goToReference: a => { const n = nodeArg(a); return openFile(n.refFile, { line: n.refLine }); },
    copyTemplatePath: async a => {
      const p = nodeArg(a).filePath;
      if (p) { await vscode.env.clipboard.writeText(p); vscode.window.setStatusBarMessage(`Copied ${p}`, 2000); }
    },
    searchTemplates: async () => {
      const items = (await request('atn/templates')) || [];
      const pick = await vscode.window.showQuickPick(items.map(t => ({
        label: `$(${t.kind === 'pipeline' ? 'play' : 'file'}) ${t.label}`,
        description: t.relativePath,
        detail: `${t.paramCount} parameter(s), ${t.requiredCount} required · used by ${t.callerCount} file(s)`,
        filePath: t.filePath,
      })), { placeHolder: 'Search templates and pipelines…', matchOnDescription: true });
      if (pick) await openFile(pick.filePath);
    },
    searchParameters: async (a = {}) => {
      // From the hover link: {filePath} of the template. From the palette:
      // the template referenced on the cursor line, or the active file itself.
      const ed = vscode.window.activeTextEditor;
      const params = a.filePath
        ? { uri: vscode.Uri.file(a.filePath).toString() }
        : ed ? { uri: ed.document.uri.toString(), line: ed.selection.active.line } : null;
      if (!params) return;
      const res = await request('atn/parameters', params);
      if (!res || !res.parameters || !res.parameters.length) {
        vscode.window.showInformationMessage('No template parameters found here.');
        return;
      }
      const pick = await vscode.window.showQuickPick(res.parameters.map(p => ({
        label: `$(${p.required ? 'circle-filled' : 'circle-outline'}) ${p.name}`,
        description: p.type + (p.default ? ` = ${p.default}` : ''),
        detail: (p.required ? 'required' : 'optional') + (p.values && p.values.length ? ` · one of ${p.values.join(', ')}` : ''),
        line: p.line,
      })), { placeHolder: 'Search template parameters…', matchOnDescription: true, matchOnDetail: true });
      if (pick) await openFile(res.filePath, { line: pick.line });
    },
    // Code lens on a pipeline ("✗ Will fail when queued: …") or the palette:
    // every problem in the pipeline and the templates it uses.
    showPipelineProblems: async (a = {}) => {
      const ed = vscode.window.activeTextEditor;
      const uri = a.uri || (ed && ed.document.uri.toString());
      if (!uri) return;
      const rep = await request('atn/pipelineCheck', { uri });
      if (!rep) {
        vscode.window.showInformationMessage('This file is a template, not a pipeline. Open the pipeline that uses it to check it.');
        return;
      }
      if (!rep.problems.length) {
        vscode.window.showInformationMessage(`${rep.relativePath}: ${rep.title.replace(/^\S+ /, '')} (${rep.templates} template(s) checked).`);
        return;
      }
      const pick = await vscode.window.showQuickPick(rep.problems.map(p => ({
        label: `$(${p.severity === 1 ? 'error' : 'warning'}) ${p.relativePath}:${p.range.start.line + 1}`,
        description: p.code,
        detail: p.message,
        problem: p,
      })), { placeHolder: `${rep.relativePath} — ${rep.title}`, matchOnDescription: true, matchOnDetail: true });
      if (!pick) return;
      const r = pick.problem.range;
      await vscode.window.showTextDocument(vscode.Uri.parse(pick.problem.uri), {
        selection: new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character),
      });
    },
    pipelinesHelp: () => vscode.env.openExternal(vscode.Uri.parse(`${DOCS_URL}#the-pipelines-view`)),
    // What "my changes" are compared with: automatic, uncommitted only, a
    // branch, or any ref typed in. Stored per branch (git config).
    chooseChangesBase: async () => {
      if (!await trusted('Comparing your changes')) return;
      const choices = await request('atn/changeBases', {});
      if (!choices || !choices.length) {
        vscode.window.showInformationMessage('Changes are compared with a git commit: open a folder that is a git repository.');
        return;
      }
      const other = { label: '$(edit) Another branch, tag or commit…', ref: undefined };
      const pick = await vscode.window.showQuickPick([
        ...choices.map(c => ({
          label: `${c.picked ? '$(check) ' : ''}${c.ref === '' ? '$(sparkle) ' : c.ref === 'HEAD' ? '$(git-commit) ' : '$(git-branch) '}${c.label}`,
          detail: c.detail, ref: c.ref,
        })),
        other,
      ], { placeHolder: 'Compare my changes with…', matchOnDetail: true });
      if (!pick) return;
      let ref = pick.ref;
      if (pick === other) {
        ref = await vscode.window.showInputBox({ prompt: 'A branch, tag or commit to compare with', placeHolder: 'origin/main, feature/story, 3f2a1c4…' });
        if (!ref) return;
      }
      try {
        await client.sendRequest('atn/setChangesBase', { ref });
      } catch (err) {
        vscode.window.showErrorMessage(`Can't compare with ${ref}: ${err && err.message}`);
        return;
      }
      refreshViews();
    },
    // Pipelines view: Azure DevOps compiles the pipelines your
    // changes reach, at the base and with your changes. The server makes a
    // plan (reads only), the user confirms it, and the server runs exactly
    // that plan (atn/azureValidate refuses another one).
    checkInAzure: async () => {
      if (!await trusted('Checking in Azure DevOps')) return;
      const plan = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Azure DevOps: finding your pipelines…' },
        () => request('atn/azurePlan', {}));
      if (!plan) return;
      if (plan.error) {
        await azureProblem(plan);
        return;
      }
      const skipped = plan.pipelines.filter(p => p.skip).map(p => `${p.relativePath}: ${p.skip}`);
      if (!plan.checkable) {
        const connect = 'Connect to Azure DevOps…';
        const pick = await vscode.window.showInformationMessage(`Nothing to check in Azure DevOps.${skipped.length ? ' ' + skipped.join('; ') : ''}`,
          ...(plan.connectRepo ? [connect] : []));
        if (pick === connect) await vscode.commands.executeCommand(`${SECTION}.connectAzure`, { repo: plan.connectRepo, check: true });
        return;
      }
      // pushing to GitHub (with the user's own credentials) asks again, even
      // after "Always" for Azure Repos pushes
      const consentKey = `azureConsent:${plan.organization}${plan.snapshots.some(s => s.github) ? ':github' : ''}`;
      if (!context.workspaceState.get(consentKey)) {
        const lines = ['Azure DevOps compiles each pipeline before and after your changes, and shows what differs. Nothing runs.', '', plan.summary, ''];
        for (const s of plan.snapshots) {
          lines.push(`Pushed to ${s.ref} in ${s.repo}${s.github ? ' (GitHub, with your own git credentials)' : ''}:`);
          for (const f of s.files) lines.push(`  ${f.status} ${f.relativePath}`);
          if (s.unpushedBase) lines.push('  (the base commit isn\'t on the server yet: its history is uploaded too)');
        }
        lines.push('', 'Checked:');
        for (const p of plan.pipelines.filter(x => !x.skip)) lines.push(`  ${p.relativePath} with pipeline #${p.definition.id} ${p.definition.name}`);
        if (skipped.length) lines.push('', 'Not checked:', ...skipped.map(x => '  ' + x));
        lines.push('', `Signed in to ${plan.organization} as ${plan.user}.`);
        const pick = await vscode.window.showInformationMessage(`Check ${plan.checkable} pipeline${plan.checkable === 1 ? '' : 's'} in Azure DevOps?`,
          { modal: true, detail: lines.join('\n') }, 'Check', 'Always for This Workspace');
        if (!pick) return;
        if (pick === 'Always for This Workspace') await context.workspaceState.update(consentKey, true);
      }
      await vscode.commands.executeCommand(`${SECTION}.pipelinesView.focus`);
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Azure DevOps', cancellable: true }, (progress, token) =>
        new Promise(resolve => {
          let last = 0;
          const sub = azureProgress.event(p => {
            if (p.finished) {
              sub.dispose();
              resolve();
              const fn = p.state === 'done' ? vscode.window.showInformationMessage : vscode.window.showWarningMessage;
              fn(p.message);
              return;
            }
            const pct = p.total ? Math.round(100 * p.done / p.total) : 0;
            progress.report({ message: p.message, increment: Math.max(0, pct - last) });
            last = Math.max(last, pct);
          });
          token.onCancellationRequested(() => request('atn/azureCancel'));
          request('atn/azureValidate', { planId: plan.id }).then(res => {
            if (!res || res.error) {
              sub.dispose();
              resolve();
              vscode.window.showErrorMessage(`Can't check in Azure DevOps: ${(res && res.error) || 'the language server is not running'}`);
            }
          });
        }));
      refreshViews();
    },
    // Which Azure DevOps organization runs this GitHub repository's pipelines?
    // Usually found on its own; this is for when it isn't, or to change it.
    // {repo, reason, candidates}: from a check that couldn't tell. {check}:
    // go on with the check once connected.
    connectAzure: async (a = {}) => {
      if (!await trusted('Connecting to Azure DevOps')) return;
      const paste = {
        label: '$(link) Paste a link to the pipeline', link: true,
        detail: 'Open the pipeline in Azure DevOps and copy the address from your browser',
      };
      const items = (a.candidates || []).filter(c => c.pipelines.length)
        .map(c => ({ label: `$(organization) ${c.organization}`, detail: `Pipelines: ${c.pipelines.join(', ')}`, organization: c.organization }));
      items.push(paste);
      items.push({ label: '$(search) Find it automatically', detail: 'Look for this repository\'s pipelines in every organization you belong to', search: true });
      items.push({ label: '$(link-external) Open Azure DevOps', detail: 'To find the pipeline and copy its address', open: true });
      let link, ask = true;
      if (a.reason) {
        // a dialog, because the reason doesn't fit in a quick pick
        const [choose, pasteLink, open] = ['Choose Organization…', 'Paste Pipeline Link…', 'Open Azure DevOps'];
        const pick = await vscode.window.showInformationMessage('Where do this repository\'s pipelines run?', {
          modal: true,
          detail: `${a.reason}.\n\nOpen the pipeline in Azure DevOps, copy the address from your browser and paste it here. You only do this once.`,
        }, ...(items.length > 3 ? [choose] : []), pasteLink, open);
        if (!pick) return;
        if (pick === open) await vscode.env.openExternal(vscode.Uri.parse('https://dev.azure.com'));
        ask = pick === choose;
      }
      while (ask) {
        const pick = await vscode.window.showQuickPick(items, {
          title: 'Where do this repository\'s pipelines run?', ignoreFocusOut: true,
          placeHolder: 'Needed once, only for code on GitHub with pipelines in Azure DevOps',
        });
        if (!pick) return;
        if (pick.open) { await vscode.env.openExternal(vscode.Uri.parse('https://dev.azure.com')); continue; }
        if (pick.search) {
          await request('atn/azureConnect', { repo: a.repo, link: '' }); // forget
          return commands.checkInAzure();
        }
        link = pick.organization;
        break;
      }
      let error, typed = '';
      for (;;) {
        if (!link) {
          link = await vscode.window.showInputBox({
            title: 'Paste a link to the pipeline', ignoreFocusOut: true, value: typed,
            prompt: error || 'Open the pipeline in Azure DevOps and copy the address from your browser',
            placeHolder: 'https://dev.azure.com/my-org/my-project/_build?definitionId=12',
          });
          if (!link) return;
        }
        const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Azure DevOps: connecting…' },
          () => request('atn/azureConnect', { repo: a.repo, link }));
        if (!res) return;
        if (!res.error) {
          const done = `${res.repo} is connected to ${res.organization}/${res.project} (${res.pipelines.slice(0, 3).join(', ')}${res.pipelines.length > 3 ? '…' : ''}).`;
          if (a.check) {
            vscode.window.setStatusBarMessage(`$(check) ${done}`, 5000);
            return commands.checkInAzure();
          }
          const next = await vscode.window.showInformationMessage(done, 'Check in Azure DevOps');
          return next ? commands.checkInAzure() : undefined;
        }
        if (res.need) return azureProblem(res);
        error = `⚠ ${res.error[0].toUpperCase()}${res.error.slice(1)}`;
        typed = link;
        link = undefined;
      }
    },
    // An "Expanded YAML changed" row: Azure's expansion at the base and with
    // your changes, side by side.
    showExpansionDiff: async a => {
      const uri = nodeArg(a).uri || (a && a.azureUri);
      if (!uri) return;
      const ex = await request('atn/azureExpansion', { uri });
      if (!ex) {
        vscode.window.showInformationMessage('No expansion to compare: check in Azure DevOps again.');
        return;
      }
      const n = ++expansionSeq;
      const name = path.basename(ex.title);
      expansions.set(`/${n}/base/${name}`, ex.base);
      expansions.set(`/${n}/change/${name}`, ex.change);
      await vscode.commands.executeCommand('vscode.diff',
        vscode.Uri.from({ scheme: 'atn-azure', path: `/${n}/base/${name}` }),
        vscode.Uri.from({ scheme: 'atn-azure', path: `/${n}/change/${name}` }),
        `${ex.title} (expanded by Azure DevOps): base ↔ your changes`);
    },
    // Code lens "N usages" above a template: peek its call sites.
    showUsages: async (a = {}) => {
      if (!a.uri) return;
      await vscode.commands.executeCommand('editor.action.findReferences',
        vscode.Uri.parse(a.uri), new vscode.Position(a.line || 0, a.character || 0));
    },
    refresh: async () => { await execute('atn.refresh'); refreshViews(); },
    expandTemplateGraph: () => graph.openPanel(),
    // From a Stats row (or a tree node): scope the graph to a file, or filter
    // the workspace graph by repository or to problems.
    showInGraph: async a => {
      const row = nodeArg(a);
      if (row.focus === 'repo') graph.showFiltered({ repos: [row.repo] });
      else if (row.focus === 'problems') graph.showFiltered({ problemsOnly: true });
      else if (row.focus === 'kind') graph.showFiltered({ kinds: row.kinds || [] });
      else if (row.filePath) graph.focusFile(row.filePath);
      else return;
      await vscode.commands.executeCommand(`${SECTION}.graphView.focus`);
    },
    fetchRepository: async a => {
      const arg = nodeArg(a);
      const alias = arg.alias || (arg.repo && arg.repo.alias);
      const file = arg.file || arg.refFile || (arg.repo && arg.repo.declaredInPath);
      if (!alias || !await trusted('Downloading repositories')) return;
      await execute('atn.fetchRepository', [{ alias, file }]);
      vscode.window.setStatusBarMessage(`$(sync~spin) Fetching @${alias}…`, 4000);
      refreshViews();
    },
    fetchAllRepositories: async () => {
      if (!await trusted('Downloading repositories')) return;
      const r = await execute('atn.fetchAllRepositories');
      vscode.window.setStatusBarMessage(`$(sync~spin) Updating ${r ? r.started : 0} repositories…`, 4000);
      refreshViews();
    },
    openRepositoryFolder: a => {
      const repo = nodeArg(a).repo;
      if (repo && repo.location && repo.location.dir) {
        vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(repo.location.dir));
      }
    },
    openCacheFolder: async () => {
      const info = await request('atn/info');
      if (!info) return;
      fs.mkdirSync(info.cacheDir, { recursive: true });
      vscode.env.openExternal(vscode.Uri.file(info.cacheDir));
    },
    setRequiredParameterColor: async () => {
      const config = vscode.workspace.getConfiguration(SECTION);
      const input = await vscode.window.showInputBox({
        title: 'Required Parameter Color',
        prompt: 'HEX color, e.g. #c92d35',
        value: config.get('requiredParameterColor'),
        validateInput: v => /^#([0-9A-Fa-f]{3}){1,2}$/.test(v) ? undefined : 'Enter a HEX color like #ff0000',
      });
      if (input) await config.update('requiredParameterColor', input, vscode.ConfigurationTarget.Global);
    },
    restartServer: async () => {
      if (client) await client.restart();
      refreshViews();
    },
    showOutput: () => output.show(),
    // Opens a pre-filled GitHub issue. {kind: 'bug'|'feature'} skips the
    // picker; {open: false} only returns the URL (used by the E2E test).
    reportIssue: async (a = {}) => {
      let kind = a.kind;
      if (!kind) {
        const pick = await vscode.window.showQuickPick([
          { label: '$(bug) Report a bug', description: 'Something doesn\'t work as expected', kind: 'bug' },
          { label: '$(lightbulb) Suggest a feature', kind: 'feature' },
          { label: '$(star-empty) Give feedback', description: 'Rate and review on the Visual Studio Marketplace', kind: 'review' },
        ], { placeHolder: 'Report a bug or suggest a feature on GitHub, or leave a review' });
        if (!pick) return undefined;
        if (pick.kind === 'review') return vscode.commands.executeCommand(`${SECTION}.giveFeedback`);
        kind = pick.kind;
      }
      // Works without a running server: that is often when people report.
      const info = await Promise.race([request('atn/info'), new Promise(r => setTimeout(r, 2000))]);
      const ext = vscode.extensions.getExtension(`bogdanbujor.${SECTION}`);
      const url = issueUrl(kind, {
        environment: [
          `Azure Templates Navigator ${ext ? ext.packageJSON.version : 'unknown'}`,
          `atn ${(info && info.version) || 'unknown (server not running)'}`,
          `${vscode.env.appName} ${vscode.version}`,
          `${os.type()} ${os.release()} ${os.arch()}`,
        ],
      });
      // A string, not Uri.parse(url): Uri re-encodes the query and would
      // turn the body's own '&' and '=' into parameter separators.
      if (a.open !== false) await vscode.env.openExternal(url);
      return url;
    },
    // The walkthrough built from shared/tips/tips.json (see scripts/copy-assets.js).
    getStarted: () => vscode.commands.executeCommand('workbench.action.openWalkthrough', `bogdanbujor.${SECTION}#getStarted`, false),
    whatsNew: async (a = {}) => {
      if (a.open !== false) await vscode.env.openExternal(CHANGELOG_URL);
      return CHANGELOG_URL;
    },
    // The Marketplace listing's review section. A string, for the same reason as above.
    giveFeedback: async (a = {}) => {
      if (a.open !== false) await vscode.env.openExternal(REVIEW_URL);
      return REVIEW_URL;
    },
  };
  for (const [name, fn] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(`${SECTION}.${name}`, fn));
  }

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (!e.affectsConfiguration(SECTION) || !client) return;
    if (e.affectsConfiguration(`${SECTION}.server.path`)) {
      vscode.commands.executeCommand(`${SECTION}.restartServer`);
      return;
    }
    client.sendNotification('workspace/didChangeConfiguration', { settings: serverSettings() });
  }));

  context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => {
    if (client) client.sendNotification('atn/trusted', {});
  }));

  await startClient(context, () => {
    refreshViews();
    announceVersion(context, request);
  });
  onEditor(vscode.window.activeTextEditor);
  refreshViews();
  // For the E2E test.
  return { request, graph, stats, pipelines, repositories, status };
}

async function deactivate() {
  if (client) await client.stop();
}

module.exports = { activate, deactivate, serverSettings };
