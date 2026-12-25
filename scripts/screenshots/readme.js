'use strict';
// The README's GIFs (docs/images/readme): drives the real extension in code-server, the browser
// build of VS Code, on a scratch copy of samples/. Unlike the other screenshots it needs no macOS
// and no Screen Recording permission.
//
//   scripts/build.sh dev                                  # atn + the VS Code client's assets
//   node scripts/screenshots/readme.js                    # every GIF
//   node scripts/screenshots/readme.js fixPipeline graph  # only these
//
// Needs ffmpeg, Playwright with Chromium, and code-server (`CODE_SERVER` = its executable or
// out/node/entry.js, default `code-server` on the PATH).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { chromium } = require('playwright');

const repo = path.resolve(__dirname, '../..');
const out = process.env.ATN_SHOTS_OUT || path.join(repo, 'docs', 'images', 'readme');
const only = process.argv.slice(2);
const PORT = Number(process.env.PORT) || 8123;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atn-readme-'));
const root = path.join(tmp, 'demo', 'samples');
const PAYMENTS = 'extends/teams/payments/azure-pipelines.yml';

const SETTINGS = {
  'workbench.colorTheme': 'Default Dark Modern', 'workbench.startupEditor': 'none', 'workbench.tips.enabled': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden', 'workbench.layoutControl.enabled': false,
  'workbench.editor.empty.hint': 'hidden', 'chat.disableAIFeatures': true, 'window.commandCenter': false,
  'window.menuBarVisibility': 'hidden', 'editor.minimap.enabled': false, 'editor.fontSize': 14,
  'editor.fontFamily': "'JetBrains Mono', Menlo, Consolas, monospace", 'editor.fontLigatures': false,
  'editor.cursorBlinking': 'solid', 'editor.hover.delay': 100, 'editor.occurrencesHighlight': 'off',
  'telemetry.telemetryLevel': 'off', 'extensions.ignoreRecommendations': true, 'files.autoSave': 'off',
  'git.enabled': false, 'workbench.statusBar.visible': false, 'editor.wordBasedSuggestions': 'off',
};

function commit() {
  const git = (...a) => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...a], { cwd: path.dirname(root) });
  git('add', '-A');
  git('commit', '-qm', 'samples');
}

function setUp() {
  fs.cpSync(path.join(repo, 'samples'), root, { recursive: true });
  execFileSync('git', ['init', '-qb', 'main'], { cwd: path.dirname(root) });
  commit();
  fs.mkdirSync(path.join(tmp, 'user', 'User'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'user', 'User', 'settings.json'), JSON.stringify(SETTINGS));
  const version = fs.readFileSync(path.join(repo, 'VERSION'), 'utf8').trim();
  fs.cpSync(path.join(repo, 'clients', 'vscode'), path.join(tmp, 'ext', `bogdanbujor.azure-templates-navigator-${version}`),
    { recursive: true, filter: f => !f.includes('.vscode-test') });
}

/** A page on the samples with `rel` open, and helpers that record frames as [png, milliseconds]. */
async function session(browser, name, rel, size) {
  const page = await (await browser.newContext({ viewport: size, deviceScaleFactor: 1.5 })).newPage();
  const payload = encodeURIComponent(JSON.stringify([['openFile', `vscode-remote://127.0.0.1:${PORT}${path.join(root, rel)}`]]));
  await page.goto(`http://127.0.0.1:${PORT}/?folder=${root}&payload=${payload}`);
  await page.waitForSelector('.codelens-decoration a', { timeout: 40000 });
  // The mouse pointer isn't part of a page screenshot, so draw one.
  await page.evaluate(() => {
    const c = document.createElement('div');
    c.id = 'pointer';
    c.style.cssText = 'position:fixed;left:-50px;top:0;z-index:999999;pointer-events:none;width:22px;height:22px';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 1v16l4.2-3.8 2.7 6 2.9-1.3-2.7-5.8h5.7z" fill="#fff" stroke="#000" stroke-width="1.2"/></svg>';
    document.body.appendChild(c);
  });
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const frames = [];
  let at = { x: size.width * 0.6, y: size.height * 0.7 };
  const s = {
    page, frames,
    wait: ms => page.waitForTimeout(ms),
    async frame(ms) {
      const f = path.join(dir, `${String(frames.length).padStart(4, '0')}.png`);
      await page.screenshot({ path: f });
      frames.push([f, ms]);
    },
    async command(title) {
      await page.keyboard.press('F1');
      await s.wait(400);
      await page.keyboard.type(title);
      await s.wait(800);
      await page.keyboard.press('Enter');
      await s.wait(1000);
    },
    async point(p) {
      await page.mouse.move(p.x, p.y);
      await page.evaluate(({ x, y }) => { const c = document.getElementById('pointer'); c.style.left = `${x - 3}px`; c.style.top = `${y - 1}px`; }, p);
      at = p;
    },
    /** Moves the pointer to a spot or the middle of a locator, easing in and out. */
    async glide(target, record = true) {
      let to = target;
      if (target.boundingBox) { const b = await target.boundingBox(); to = { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
      const from = at, n = 10;
      for (let i = 1; i <= n; i++) {
        const t = i / n, k = t * t * (3 - 2 * t);
        await s.point({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
        if (record) await s.frame(50);
      }
    },
    async click(target, record) { await s.glide(target, record); await page.mouse.down(); await page.mouse.up(); await s.wait(350); },
    /** Films an animation for about `ms`. */
    async record(ms) {
      let t = Date.now();
      for (const end = t + ms; t < end;) { await s.frame(0); const now = Date.now(); frames[frames.length - 1][1] = now - t; t = now; }
    },
    async type(text) { for (const ch of text) { await page.keyboard.type(ch); await s.wait(60); await s.frame(80); } },
    line: text => page.locator('.view-line', { hasText: text }).first(),
  };
  await s.wait(2500);
  await s.command('Notifications: Clear All Notifications');
  return s;
}

function encode(name, frames, width) {
  const list = path.join(tmp, `${name}.txt`);
  const line = ([f, ms]) => `file '${f}'\nduration ${ms / 1000}\n`;
  fs.writeFileSync(list, frames.map(line).join('') + `file '${frames[frames.length - 1][0]}'\n`);
  fs.mkdirSync(out, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-fps_mode', 'vfr', '-filter_complex',
    `scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    '-loop', '0', path.join(out, `${name}.gif`)]);
}

const SHOTS = {
  // The template graph: deeper around a template, then the whole workspace, then only problems.
  graph: { file: 'extends/platform-templates/pipelines/secure-base.yml', size: { width: 1100, height: 600 }, async run(s) {
    await s.command('View: Close Primary Side Bar');
    await s.command('Azure Templates: Open Graph in Editor');
    await s.wait(3500);
    const graph = s.page.frameLocator('iframe.webview').frameLocator('iframe');
    await s.frame(1500);
    await s.glide(graph.locator('.node', { hasText: 'secure-base.yml' }).first().locator('circle').first());
    await s.wait(900);
    await s.frame(2600);
    await s.click(graph.locator('#btn-depth-inc'));
    await s.record(2000);
    await s.frame(1000);
    await s.click(graph.locator('#btn-file-scope'));
    await s.record(1500);
    await s.click({ x: 900, y: 520 }); // the background: nothing selected
    await s.record(500);
    await s.frame(1500);
    await s.click(graph.locator('#flt-problems'));
    await s.record(2500);
    await s.frame(2500);
  } },
  // Completing a template path writes the call with its required parameters.
  complete: { file: 'azure-pipelines.yml', size: { width: 1000, height: 480 }, async run(s) {
    await s.command('View: Close Primary Side Bar');
    await s.point({ x: 850, y: 420 });
    await s.page.keyboard.press('Control+g');
    await s.wait(400);
    await s.page.keyboard.type('41');
    await s.page.keyboard.press('Enter');
    await s.wait(500);
    await s.page.keyboard.press('End');
    await s.page.keyboard.press('Enter');
    await s.wait(500);
    await s.frame(900);
    await s.type('- template: templates/noti');
    await s.page.keyboard.press('Control+Space');
    await s.wait(1000);
    await s.frame(2200);
    await s.page.keyboard.press('Enter');
    await s.wait(900);
    await s.frame(1400);
    await s.type('Build finished');
    await s.wait(900);
    await s.frame(2500);
  } },
  // The Pipelines view says a pipeline will fail; a quick fix turns its verdict green.
  // Last, because it leaves a typo in the scratch samples.
  fixPipeline: { file: PAYMENTS, size: { width: 1100, height: 580 }, prepare() {
    const f = path.join(root, PAYMENTS);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^#.*\n/gm, '').replace('dotnetVersion:', 'dotnetVersoin:'));
    commit();
  }, async run(s) {
    await s.command('Azure Templates: Show Everything');
    await s.command('Azure Templates Navigator: Focus on Pipelines View');
    for (const view of ['Dependencies', 'Template Graph', 'Diagnostics', 'Repositories', 'Stats', 'Help and Feedback']) {
      const header = s.page.locator('.pane-header.expanded', { hasText: view }).first();
      if (await header.count()) { await header.click({ position: { x: 60, y: 10 } }); await s.wait(300); }
    }
    await s.click(s.line('trigger:'), false);
    await s.frame(1500);
    const typo = s.page.locator('.view-line span span', { hasText: 'dotnetVersoin' }).last();
    await s.glide(typo);
    await s.wait(900);
    await s.frame(2600);
    await s.click(typo);
    await s.page.keyboard.press('Control+.');
    await s.wait(1200);
    await s.frame(1500);
    await s.page.keyboard.press('Enter');
    await s.wait(150);
    await s.record(1500);
    await s.glide({ x: 480, y: 88 });
    await s.frame(3000);
  } },
};

(async () => {
  setUp();
  const bin = process.env.CODE_SERVER || 'code-server';
  const args = ['--auth', 'none', '--bind-addr', `127.0.0.1:${PORT}`, '--user-data-dir', path.join(tmp, 'user'), '--extensions-dir', path.join(tmp, 'ext'),
    '--disable-telemetry', '--disable-update-check', '--disable-workspace-trust'];
  const server = bin.endsWith('.js') ? spawn(process.execPath, [bin, ...args]) : spawn(bin, args);
  const browser = await chromium.launch();
  try {
    await new Promise((ok, fail) => { server.on('error', fail); server.stdout.on('data', d => /listening on http/.test(d) && ok()); });
    for (const [name, shot] of Object.entries(SHOTS)) {
      if (only.length && !only.includes(name)) continue;
      if (shot.prepare) shot.prepare();
      const s = await session(browser, name, shot.file, shot.size);
      await shot.run(s);
      if (process.env.KEEP) fs.cpSync(path.join(tmp, name), path.join(process.env.KEEP, name), { recursive: true });
      encode(name, s.frames, 1200);
      await s.page.context().close();
      console.log('gif', name, s.frames.length, 'frames');
    }
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exit(1); });
