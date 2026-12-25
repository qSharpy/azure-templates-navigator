'use strict';
const assert = require('assert');
const path = require('path');
const vscode = require('vscode');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await sleep(200);
  }
}

async function run() {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ext = vscode.extensions.getExtension('bogdanbujor.azure-templates-navigator');
  await ext.activate();
  const uri = vscode.Uri.file(path.join(root, 'azure-pipelines.yml'));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);

  // 1. diagnostics published by the server
  const diags = await waitFor(() => {
    const d = vscode.languages.getDiagnostics(uri);
    return d.length ? d : null;
  });
  const codes = diags.map(d => String(d.code));
  console.log('diagnostics:', codes.join(', '));
  assert.ok(codes.includes('missing-required-param'));

  // 2. hover on a template line
  const tplLine = doc.getText().split('\n').findIndex(l => l.includes('template: templates/build-dotnet.yml'));
  const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, new vscode.Position(tplLine, 16));
  const md = hovers.map(h => h.contents.map(c => c.value || c).join('')).join('');
  console.log('hover:', md.slice(0, 120).replace(/\n/g, ' '));
  assert.ok(md.includes('Parameters'));
  assert.ok(md.includes('azure-templates-navigator.searchParameters'), 'hover has parameter search link');

  // 3. completion inside a parameters block
  const comp = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, new vscode.Position(tplLine + 2, 14));
  console.log('completions:', comp.items.slice(0, 5).map(i => typeof i.label === 'string' ? i.label : i.label.label).join(', '));
  assert.ok(comp.items.length > 0);

  // 3b. accepting a template path completion also adds the required parameters,
  //     lined up under `template:` (VS Code must not re-indent them). Edited in memory, then reverted.
  {
    const editor = vscode.window.activeTextEditor;
    const at = doc.getText().split('\n').findIndex(l => l.includes('- template: templates/notify-teams.yml'));
    const indent = doc.lineAt(at).text.match(/^\s*/)[0];
    const typed = `${indent}- template: templates/notify-te`;
    await editor.edit(e => e.insert(new vscode.Position(at, 0), typed + '\n'));
    editor.selection = new vscode.Selection(at, typed.length, at, typed.length);
    // Wait until the server answers for the edited text before opening the
    // suggest widget: a fixed sleep alone was flaky on a busy machine.
    const direct = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(at, typed.length));
    assert.ok(direct.items.some(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'templates/notify-teams.yml'), 'notify-teams.yml is offered');
    await vscode.commands.executeCommand('editor.action.triggerSuggest');
    await sleep(2500);
    await vscode.commands.executeCommand('acceptSelectedSuggestion');
    await sleep(500);
    const got = [0, 1, 2].map(i => doc.lineAt(at + i).text);
    console.log('accepted completion:', JSON.stringify(got));
    const key = ' '.repeat(indent.length + 2);
    await vscode.commands.executeCommand('workbench.action.files.revert'); // before asserting: never leave the sample edited
    assert.deepStrictEqual(got, [`${indent}- template: templates/notify-teams.yml`, `${key}parameters:`, `${key}  message: ''`]);
  }

  // 4. quick fixes for a diagnostic
  const missing = diags.find(d => d.code === 'missing-required-param');
  const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, missing.range);
  console.log('actions:', actions.map(a => a.title).join(' | '));
  assert.ok(actions.some(a => a.title.startsWith('Add missing parameter')));

  // 5. go to definition
  const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, new vscode.Position(tplLine, 16));
  assert.ok(defs.length === 1);

  // 6. commands registered
  const all = await vscode.commands.getCommands(true);
  for (const c of ['searchTemplates', 'searchParameters', 'fetchRepository', 'fetchAllRepositories', 'refresh', 'expandTemplateGraph', 'showUsages', 'reportIssue', 'giveFeedback', 'showPipelineProblems', 'getStarted', 'whatsNew']) {
    assert.ok(all.includes(`azure-templates-navigator.${c}`), c);
  }
  // 6b. Report Issue: a pre-filled GitHub URL with versions and nothing local
  const issue = await vscode.commands.executeCommand('azure-templates-navigator.reportIssue', { kind: 'bug', open: false });
  const q = new URL(issue).searchParams;
  console.log('issue url:', issue.length, 'chars;', q.get('body').split('\n').filter(l => l.startsWith('- ')).join(' | '));
  console.log('issue url survives Uri.parse:', vscode.Uri.parse(issue).toString() === issue);
  assert.ok(issue.startsWith('https://github.com/qSharpy/azure-templates-navigator/issues/new?'));
  assert.strictEqual(q.get('labels'), 'bug');
  assert.ok(q.get('body').includes('### What happened?'));
  assert.ok(/- atn \d+\.\d+\.\d+/.test(q.get('body')), 'atn version from the running server');
  assert.ok(!q.get('body').includes(root), 'no workspace paths in the issue');
  const feature = new URL(await vscode.commands.executeCommand('azure-templates-navigator.reportIssue', { kind: 'feature', open: false }));
  assert.strictEqual(feature.searchParams.get('labels'), 'enhancement');
  const review = await vscode.commands.executeCommand('azure-templates-navigator.giveFeedback', { open: false });
  assert.ok(review.startsWith('https://marketplace.visualstudio.com/items?itemName=bogdanbujor.azure-templates-navigator'));
  // 6c. Get Started: one walkthrough step per shared tip, each with its media
  const tips = require(path.join(__dirname, '..', '..', '..', '..', 'shared', 'tips', 'tips.json')).tips;
  const steps = ext.packageJSON.contributes.walkthroughs[0].steps;
  assert.deepStrictEqual(steps.map(s => s.id), tips.map(t => t.id));
  for (const s of steps) {
    const media = s.media.image || s.media.markdown;
    assert.ok(require('fs').existsSync(path.join(ext.extensionPath, media)), media);
  }
  await vscode.commands.executeCommand('azure-templates-navigator.getStarted');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  assert.ok((await vscode.commands.executeCommand('azure-templates-navigator.whatsNew', { open: false })).endsWith('/CHANGELOG.md'));
  // 7. navigation on an extends: template — usages lens, references, outline
  const base = vscode.Uri.file(path.join(root, 'extends/platform-templates/pipelines/secure-base.yml'));
  await vscode.workspace.openTextDocument(base);
  const lenses = await waitFor(async () => {
    const l = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', base);
    return l && l.length ? l : null;
  });
  console.log('code lens:', lenses[0].command.title);
  assert.ok(/^\d+ usages/.test(lenses[0].command.title), 'usage lens');
  assert.strictEqual(lenses[0].command.command, 'azure-templates-navigator.showUsages');
  const refs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', base, new vscode.Position(0, 0));
  console.log('references:', refs.length);
  assert.ok(refs.some(r => r.uri.fsPath.endsWith(path.join('teams', 'search', 'azure-pipelines.yml'))), 'search team extends secure-base');
  const syms = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', base);
  console.log('symbols:', syms.map(s => s.name).join(', '));
  assert.ok(syms.some(s => s.name === 'parameters' && s.children.some(c => c.name === 'stages')), 'outline has parameters');

  // 8. Stats view (atn/stats) and Show in Graph (atn/graph filters)
  const api = ext.exports;
  for (const c of ['showInGraph']) assert.ok(all.includes(`azure-templates-navigator.${c}`), c);
  const sections = await waitFor(() => api.request('atn/stats'));
  console.log('stats:', sections.map(s => `${s.id}=${s.rows.length}`).join(', '));
  const byId = Object.fromEntries(sections.map(s => [s.id, s]));
  for (const id of ['overview', 'problemsByType', 'mostUsed', 'misCalled', 'fanOut', 'unused', 'repositories']) assert.ok(byId[id], id);
  assert.ok(byId.mostUsed.rows.length > 0 && byId.mostUsed.rows[0].focus === 'file');
  assert.ok(byId.unused.rows.some(r => r.filePath.endsWith('stale-template.yml')), 'stale-template.yml is unused');
  const roots = await api.stats.getChildren();
  assert.strictEqual(roots.length, sections.length);
  const usedRows = await api.stats.getChildren(roots.find(r => r.section.id === 'mostUsed'));
  const usedItem = api.stats.getTreeItem(usedRows[0]);
  assert.strictEqual(usedItem.command.command, 'azure-templates-navigator.openTemplate');
  assert.strictEqual(usedItem.contextValue, 'stat-file');

  // Show in Graph on a template: the graph is scoped to it, nodes carry size and tooltip.
  const top = usedRows[0].row;
  await vscode.commands.executeCommand('azure-templates-navigator.showInGraph', usedRows[0]);
  const fg = await waitFor(() => {
    const l = api.graph.lastGraph;
    return l && l.scopedFile === top.filePath ? l : null;
  });
  const focal = fg.nodes.find(n => n.filePath === top.filePath);
  console.log('graph focus:', top.label, `weight ${focal.weight},`, `${fg.nodes.length}/${fg.totalNodes} nodes`);
  assert.ok(focal.weight > 0 && focal.callers > 0 && focal.tooltip.includes('Used by'), 'node size and tooltip');

  // By repository: the workspace graph filtered to that repository (callers faded).
  const repoRow = byId.repositories.rows[0];
  await vscode.commands.executeCommand('azure-templates-navigator.showInGraph', { row: repoRow });
  const rg = await waitFor(() => {
    const l = api.graph.lastGraph;
    return l && !l.scopedFile && l.filter.repos[0] === repoRow.repo ? l : null;
  });
  console.log('graph repo filter:', repoRow.repo, `${rg.nodes.length}/${rg.totalNodes} nodes`);
  assert.ok(rg.nodes.length > 0 && rg.nodes.length < rg.totalNodes);
  assert.ok(rg.nodes.every(n => n.context || n.repoName === repoRow.repo));
  assert.ok(rg.facets.repos.length > 1);

  // Errors: problems only.
  const errRow = byId.overview.rows.find(r => r.kind === 'error');
  await vscode.commands.executeCommand('azure-templates-navigator.showInGraph', { row: errRow });
  const pg = await waitFor(() => {
    const l = api.graph.lastGraph;
    return l && l.filter.problemsOnly ? l : null;
  });
  console.log('graph problems:', `${pg.nodes.length}/${pg.totalNodes} nodes, facet ${pg.facets.problems}`);
  assert.ok(pg.nodes.filter(n => !n.context).every(n => n.broken || n.errors || n.warnings));
  assert.ok(pg.nodes.some(n => n.broken), 'broken references are kept');
  assert.ok(pg.activeFile, 'a workspace graph knows the active file, to select it');

  // Show in Graph on a file after that: the problems filter is cleared.
  await vscode.commands.executeCommand('azure-templates-navigator.showInGraph', usedRows[0]);
  const cleared = await waitFor(() => {
    const l = api.graph.lastGraph;
    return l && l.scopedFile === top.filePath && !l.filter.problemsOnly ? l : null;
  });
  assert.strictEqual(cleared.nodes.length, cleared.totalNodes, 'file focus shows the whole neighbourhood');

  // Overview drill-downs: Broken references lists each reference, clicking one goes to it;
  // the row itself only expands.
  const ovRows = await api.stats.getChildren(roots.find(r => r.section.id === 'overview'));
  const brokenEl = ovRows.find(r => r.row.label === 'Broken references');
  const brokenKids = await api.stats.getChildren(brokenEl);
  console.log('broken references:', brokenKids.map(k => `${k.row.label} (${k.row.description})`).join(', '));
  assert.strictEqual(brokenKids.length, brokenEl.row.value);
  assert.strictEqual(api.stats.getTreeItem(brokenEl).command, undefined, 'a row with children only expands');
  const brokenItem = api.stats.getTreeItem(brokenKids[0]);
  assert.strictEqual(brokenItem.command.command, 'azure-templates-navigator.openTemplate');
  assert.ok(brokenItem.command.arguments[0].line > 0);
  const pipeItem = api.stats.getTreeItem(ovRows.find(r => r.row.label === 'Pipelines'));
  assert.strictEqual(pipeItem.command.command, 'azure-templates-navigator.pipelinesView.focus');

  // Repositories: each repository lists the templates used from it, then "Declared in".
  const repoEls = await api.repositories.getChildren();
  const platform = repoEls.find(r => r.repo.alias === 'platform');
  assert.ok(platform && platform.repo.declaredInPath, 'fetch resolves the alias in a declaring file');
  const kids = await api.repositories.getChildren(platform);
  const labels = kids.map(k => api.repositories.getTreeItem(k)).map(i => `${i.label} (${i.description})`);
  console.log('repository @platform:', labels.join(', '));
  assert.ok(kids[0].template && api.repositories.getTreeItem(kids[0]).command.arguments[0].filePath, 'a used template opens');
  const declGroup = kids[kids.length - 1];
  assert.ok(declGroup.declGroup && declGroup.children.length > 0);
  const declItem = api.repositories.getTreeItem(declGroup.children[0]);
  assert.strictEqual(declItem.command.command, 'azure-templates-navigator.openTemplate');

  // 9. pipeline verdict lens on a root pipeline
  const verdict = await waitFor(async () => {
    const l = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', uri);
    return l && l.length ? l : null;
  });
  console.log('verdict lens:', verdict[0].command.title);
  assert.ok(verdict[0].command.title.startsWith('✗ Will fail when queued'), 'verdict lens');
  assert.strictEqual(verdict[0].command.command, 'azure-templates-navigator.showPipelineProblems');

  // 10. Pipelines view: My changes, then every root pipeline with its verdict,
  //     failing first, problems underneath
  const pipelineSections = async () => {
    const [mine, all] = (await api.pipelines.getChildren()) || [];
    return mine && all ? { mine, all } : null;
  };
  const plRows = await waitFor(async () => {
    const r = await pipelineSections();
    return r && r.all.children.length && r.all.children[0].report ? r.all.children : null;
  });
  assert.strictEqual(api.pipelines.getTreeItem((await pipelineSections()).mine).label, 'My changes');
  console.log('pipelines:', plRows.map(r => `${r.report.relativePath}=${r.report.verdict}`).join(', '));
  const rank = { fail: 0, warn: 1, ok: 2 };
  for (let i = 1; i < plRows.length; i++) {
    assert.ok(rank[plRows[i - 1].report.verdict] <= rank[plRows[i].report.verdict], 'failing pipelines first');
  }
  const mainPipe = plRows.find(r => r.report.relativePath === 'azure-pipelines.yml');
  assert.strictEqual(mainPipe.report.verdict, 'fail');
  assert.ok(api.pipelines.getTreeItem(mainPipe).description.startsWith('Will fail when queued'), 'verdict as description');
  const problemItem = api.pipelines.getTreeItem((await api.pipelines.getChildren(mainPipe))[0]);
  assert.strictEqual(problemItem.command.command, 'azure-templates-navigator.openTemplate');
  assert.ok(problemItem.command.arguments[0].filePath, 'problem opens its file');

  // 11. My changes: an unsaved edit that passes an unknown parameter shows up
  //     as new in the pipeline that has it, with the base named on top and
  //     the big picture under it. Edited in memory, then reverted.
  //     The base is pinned to HEAD (uncommitted changes only), so a base picked
  //     in this checkout (git config branch.<b>.atnBase) can't add problems the
  //     test doesn't expect; the picked base is put back afterwards.
  const bases = (await api.request('atn/changeBases', {})) || [];
  const picked = bases.find(b => b.picked);
  if (bases.length) await api.request('atn/setChangesBase', { ref: 'HEAD' });
  try {
    await vscode.commands.executeCommand('azure-templates-navigator.showMyChanges'); // the Diagnostics view
    const changes = await waitFor(() => api.request('atn/changes', {}));
    if (!changes.available) {
      console.log('my changes unavailable:', changes.reason); // e.g. a source tarball without .git
      assert.strictEqual((await pipelineSections()).mine.description, changes.reason);
    } else {
      const base = (await pipelineSections()).mine.children.find(x => x.base);
      assert.strictEqual(base.label, 'Uncommitted changes only', 'base row');
      assert.strictEqual(api.pipelines.getTreeItem(base).command.command, 'azure-templates-navigator.chooseChangesBase');
      const editor = await vscode.window.showTextDocument(doc);
      const at = doc.getText().split('\n').findIndex(l => /^\s+parameters:\s*$/.test(l));
      const indent = doc.lineAt(at).text.match(/^\s*/)[0] + '  ';
      await editor.edit(e => e.insert(new vscode.Position(at + 1, 0), `${indent}atnE2eNotAParameter: x\n`));
      const row = await waitFor(async () => {
        const r = await pipelineSections();
        return ((r && r.mine.children) || []).find(x => x.change && x.change.relativePath === 'azure-pipelines.yml'
          && x.change.new.some(p => p.message.includes('atnE2eNotAParameter'))) || null;
      });
      console.log('my changes:', row.change.title);
      const { mine } = await pipelineSections();
      assert.ok(/^\d+ new problem/.test(mine.description), `what your changes did: ${mine.description}`);
      assert.ok(mine.children.some(x => x.section && x.label.startsWith('Files changed')), 'the files you changed');
      // Check in Azure DevOps comes first, also while it is turned off
      const check = api.pipelines.getTreeItem(mine.children[0]);
      assert.strictEqual(check.command.command, 'azure-templates-navigator.checkInAzure');
      assert.ok(/^\+\d+ new/.test(row.change.title), 'new problems first in the title');
      const newSection = (await api.pipelines.getChildren(row)).find(c => c.section);
      assert.ok(newSection.label.startsWith('New ('), 'new problems listed under the pipeline');
      // the Diagnostics view follows the same mode: only the new problem
      const diag = await waitFor(async () => {
        const r = await api.diagnostics.getChildren();
        return r && r[0] && r[0].base && r.some(x => x.file && x.children.some(d => d.diag.message.includes('atnE2eNotAParameter'))) ? r : null;
      });
      assert.ok(!diag.some(x => x.file && x.children.some(d => !d.diag.message.includes('atnE2eNotAParameter'))), 'only new problems in My changes');
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
    await vscode.commands.executeCommand('azure-templates-navigator.showAllPipelines');
  } finally {
    if (bases.length) await api.request('atn/setChangesBase', { ref: picked ? picked.ref : '' });
  }

  // 12. Check in Azure DevOps: off by default. Turned on, the plan says why the samples can't be checked (they aren't
  //     on Azure Repos, so nothing reaches the network).
  {
    const off = await api.request('atn/azurePlan', {});
    assert.ok(off && off.disabled, 'Azure checks are off by default');
    const config = vscode.workspace.getConfiguration('azure-templates-navigator');
    await config.update('azure.enabled', true, vscode.ConfigurationTarget.Global);
    const plan = await waitFor(async () => {
      const p = await api.request('atn/azurePlan', {});
      return p && !p.disabled ? p : null;
    });
    assert.ok(plan.error, `no plan for the samples: ${JSON.stringify(plan)}`);
    const bad = await api.request('atn/azureConnect', { repo: 'contoso/shop', link: 'https://example.com' });
    assert.ok(/isn't an Azure DevOps address/.test(bad.error), JSON.stringify(bad));
    await config.update('azure.enabled', undefined, vscode.ConfigurationTarget.Global);
  }

  await vscode.commands.executeCommand('workbench.view.extension.azure-templates-navigator');
  await sleep(1500);
  console.log('E2E OK');
}

module.exports = { run };
