// Browser integration checks.
//
//   node tools/browsercheck.mjs                      the production build in dist/, served under /handshake/
//   node tools/browsercheck.mjs --url http://localhost:5173/     a running dev server (or the deployed site)
//   … --shots <dir>      also save reference screenshots
//   … --artifacts <dir>  where failure screenshots and logs go (default: artifacts/browser)
//
// Each numbered section runs in its own page. A section that fails or throws
// leaves a screenshot and its console output behind, and the rest still run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser } from './lib/browser.mjs';
import { target } from './lib/serve.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
// Take every flag before reading positionals, so a flag's value is never mistaken for one.
const flags = { artifacts: flag('artifacts'), shots: flag('shots'), url: flag('url') };
const artifacts = flags.artifacts ?? 'artifacts/browser';
const shots = flags.shots ?? argv[1];
const site = await target(flags.url ?? argv[0]);
const base = site.url;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await launchBrowser();
console.log(`checking ${base}${site.served ? '  (dist/ served under a subpath)' : ''}  with ${browser.browserType().name()} ${browser.version()}\n`);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

/** Every page opened by the section in progress, so a failure can be photographed. */
let opened = [];
/** Requests that left the site's own path, or failed: evidence of a root-hosting assumption. */
const strays = [];

async function section(name, run) {
  opened = [];
  const before = results.length;
  let thrown = null;
  try { await run(); } catch (error) { thrown = error; check(`${name}: ran to completion`, false, String(error?.message ?? error).split('\n')[0]); }
  const failed = results.slice(before).some((r) => !r.ok);
  if (failed) {
    mkdirSync(artifacts, { recursive: true });
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    let n = 0;
    for (const { page, errors } of opened) {
      n++;
      await page.screenshot({ path: `${artifacts}/${slug}-${n}.png` }).catch(() => {});
      const state = await page.evaluate(() => JSON.stringify(window.handshake?.state?.() ?? null)).catch(() => 'unavailable');
      writeFileSync(`${artifacts}/${slug}-${n}.log`, [`url: ${page.url()}`, `state: ${state}`, `thrown: ${thrown?.stack ?? 'no'}`, 'console errors:', ...errors].join('\n') + '\n');
    }
  }
  for (const { context } of opened) await context.close().catch(() => {});
}

async function open(query, viewport = { width: 1280, height: 800 }, { init, ...extra } = {}) {
  const context = await browser.newContext({ viewport, ...extra });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const home = new URL(base);
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.protocol === 'data:' || u.protocol === 'blob:') return;
    if (u.origin !== home.origin || !u.pathname.startsWith(home.pathname)) strays.push(`outside ${home.pathname}: ${r.url()}`);
    else if (r.status() >= 400) strays.push(`${r.status()}: ${r.url()}`);
  });
  page.on('requestfailed', (r) => strays.push(`failed: ${r.url()}`));
  await page.goto(base + query);
  await page.waitForTimeout(400);
  const handle = { page, errors, context };
  opened.push(handle);
  return handle;
}
const state = (page) => page.evaluate(() => {
  const c = window.__handshake.controller;
  const onsets = (src) => c.sim.log.filter((e) => e.type === 'impulse' && e.kind === 'onset' && e.source === src);
  return { mode: c.mode, tick: c.sim.tick, blind: c.blind, ended: c.ended, kind: c.sim.config.counterpart.kind,
    human: onsets('human').map((e) => [e.reed, e.site]), organism: onsets('organism').length,
    releases: c.sim.log.filter((e) => e.type === 'impulse' && e.kind === 'release' && e.source === 'human').length };
});
const point = (page, reed, along = 0.5) => page.evaluate(([r, a]) => {
  const L = window.__handshake.renderer.layout; const t = r / (L.reedCount - 1);
  const ang = (-235 + t * 290) * Math.PI / 180; const outer = L.radius * (1 - 0.44 * Math.pow(t, 0.85));
  const rad = L.innerRadius + (outer - L.innerRadius) * a;
  return { x: L.cx + Math.cos(ang) * rad, y: L.cy + Math.sin(ang) * rad };
}, [reed, along]);
const begin = async (page) => { await page.click('#begin'); await page.waitForTimeout(900); };

// 1. Desktop: begin, tap, hold, drag -----------------------------------------
await section('desktop', async () => {
  const { page, errors } = await open('?seed=7');
  let s = await state(page);
  check('idle before the first touch', s.mode === 'idle' && s.tick === 0);
  await begin(page);
  s = await state(page);
  check('begins live after the introductory touch', s.mode === 'live' && s.tick > 20);
  const audio = await page.evaluate(() => document.querySelector('#begin').classList.contains('gone'));
  check('introductory affordance disappears', audio);
  let p = await point(page, 9);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up();
  await page.waitForTimeout(100);
  s = await state(page);
  check('a tap excites the touched reed', s.human.length === 1 && s.human[0][0] === 9, JSON.stringify(s.human));
  p = await point(page, 4);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(700);
  const during = await state(page);
  await page.mouse.up(); await page.waitForTimeout(100);
  s = await state(page);
  check('a held reed is released only on letting go', during.releases === 1 && s.releases === 2);
  const a = await point(page, 12, 0.6); const b = await point(page, 17, 0.6);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let k = 1; k <= 20; k++) { await page.mouse.move(a.x + (b.x - a.x) * k / 20, a.y + (b.y - a.y) * k / 20); await page.waitForTimeout(15); }
  await page.mouse.up(); await page.waitForTimeout(100);
  s = await state(page);
  const glide = s.human.slice(2).map((h) => h[0]);
  check('dragging across reeds plays each in turn', glide.length >= 5 && glide[0] === 12 && glide.at(-1) === 17, glide.join(','));
  await page.mouse.click(640, 400);
  await page.waitForTimeout(100);
  check('the centre is not playable', (await state(page)).human.length === s.human.length);
  await page.waitForTimeout(3500);
  s = await state(page);
  check('the adaptive counterpart answers', s.organism > 0, `${s.organism} notes`);

  // Tab suspension.
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(300);
  const hidden = await state(page);
  await page.waitForTimeout(2000);
  const stillHidden = await state(page);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(600);
  const visible = await state(page);
  check('time stops while the tab is hidden and resumes after', hidden.mode === 'paused' && stillHidden.tick === hidden.tick && visible.mode === 'live' && visible.tick > hidden.tick && visible.tick - hidden.tick < 150, `${hidden.tick} → ${visible.tick} after 2 s hidden`);

  // Resize.
  await page.setViewportSize({ width: 900, height: 620 });
  await page.waitForTimeout(200);
  const size = await page.evaluate(() => { const c = document.getElementById('stage'); const L = window.__handshake.renderer.layout; return { w: c.width, cw: c.clientWidth, lw: L.width, r: L.radius }; });
  check('layout follows a resize', size.lw === 900 && size.r < 260, JSON.stringify(size));
  await page.setViewportSize({ width: 1280, height: 800 });

  // End, review, again.
  await page.click('#menu-dot'); await page.click('#menu [data-action="end"]');
  await page.waitForTimeout(400);
  s = await state(page);
  const obsOpen = await page.evaluate(() => !document.getElementById('observatory').hidden);
  check('ending freezes the session and opens the record', s.mode === 'paused' && s.ended && obsOpen);
  const tickAtEnd = s.tick;
  p = await point(page, 9);
  await page.mouse.click(p.x * 0.52, p.y); // instrument is docked left now; any touch must not alter an ended session
  await page.waitForTimeout(200);
  check('an ended session cannot be altered by touching', (await state(page)).tick === tickAtEnd);
  await page.click('#menu-dot'); await page.click('#menu [data-action="again"]');
  await page.waitForTimeout(500);
  s = await state(page);
  check('"again" starts a fresh live session', s.mode === 'live' && !s.ended && s.tick < 120 && s.human.length === 0);
  check('no console errors (desktop)', errors.length === 0, errors.join(' | '));
});

// 2. Blind mode --------------------------------------------------------------
await section('blind', async () => {
  const { page, errors } = await open('?condition=blind&seed=5');
  await begin(page);
  let s = await state(page);
  check('blind session is flagged', s.blind === true);
  await page.keyboard.press('o');
  await page.waitForTimeout(200);
  const sealedText = await page.evaluate(() => document.getElementById('observatory').innerText);
  check('observatory is sealed while blind', /sealed/i.test(sealedText) && !sealedText.includes(s.kind) && !/seed/i.test(sealedText));
  await page.click('#menu-dot');
  const menuHidesObs = await page.evaluate(() => document.querySelector('#menu [data-action="observatory"]').hidden);
  check('menu offers no observatory while blind', menuHidesObs);
  if (shots) await page.screenshot({ path: `${shots}/blind-sealed.png` });
  await page.click('#observatory [data-do="end"]');
  await page.waitForTimeout(400);
  const revealed = await page.evaluate(() => document.getElementById('observatory').innerText);
  s = await state(page);
  check('ending reveals the condition and evidence', !s.blind && revealed.includes(s.kind) && /Observatory/i.test(revealed), s.kind);
  await page.click('[data-tab="session"]');
  await page.waitForTimeout(200);
  check('the record notes that it was blind', /was blind/.test(await page.evaluate(() => document.querySelector('.obs-body').innerText)));
  const kinds = new Set();
  for (let seed = 1; seed <= 24; seed++) kinds.add(await page.evaluate((sd) => {
    const { Rng } = window.__handshake.lab;
    return new Rng(sd).fork('blind-assignment').pick(['passive', 'echo', 'adaptive', 'yoked']);
  }, seed));
  check('blind assignment covers every condition', kinds.size === 4, [...kinds].join(','));
  check('no console errors (blind)', errors.length === 0, errors.join(' | '));
});

// 3. Each control condition runs --------------------------------------------
for (const kind of ['passive', 'echo', 'yoked']) await section(`condition ${kind}`, async () => {
  const { page, errors } = await open(`?condition=${kind}&seed=3`);
  await begin(page);
  for (const r of [8, 10, 12]) { const p = await point(page, r); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up(); await page.waitForTimeout(200); }
  await page.waitForTimeout(kind === 'yoked' ? 4500 : 2600);
  const s = await state(page);
  const expected = kind === 'passive' ? s.organism === 0 : kind === 'echo' ? s.organism === 3 : s.organism > 0;
  check(`${kind} condition behaves as specified`, s.kind === kind && expected && errors.length === 0, `${s.organism} organism notes`);
});

// 4. Frame mapping -----------------------------------------------------------
await section('mapping', async () => {
  const { page } = await open('?mapping=scatter&seed=3');
  await begin(page);
  const p = await point(page, 5);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(150);
  const s = await state(page);
  check('scatter mapping sends reed 5 to a distant site', s.human[0][0] === 5 && s.human[0][1] === 19, JSON.stringify(s.human[0]));
});

// 5. Phone-sized touch screen -----------------------------------------------
await section('phone', async () => {
  const { page, errors } = await open('?seed=7', { width: 390, height: 844 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  await page.touchscreen.tap(195, 780);
  await page.waitForTimeout(900);
  for (const r of [6, 9, 12]) { const p = await point(page, r, 0.55); await page.touchscreen.tap(p.x, p.y); await page.waitForTimeout(240); }
  await page.waitForTimeout(2600);
  const s = await state(page);
  const reedGap = await page.evaluate(() => { const L = window.__handshake.renderer.layout; return (290 / 20) * Math.PI / 180 * (L.innerRadius + L.radius) / 2; });
  check('touch plays reeds on a phone-sized screen', s.mode === 'live' && s.human.map((h) => h[0]).join() === '6,9,12', JSON.stringify(s.human));
  check('reeds are far enough apart for a fingertip at mid-length', reedGap > 20, `${reedGap.toFixed(1)} px`);
  if (shots) await page.screenshot({ path: `${shots}/phone.png` });
  await page.keyboard.press('o');
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: `${shots}/phone-observatory.png` });
  check('no console errors (phone)', errors.length === 0, errors.join(' | '));
});

// 6. Evaluator API ----------------------------------------------------------
await section('evaluator', async () => {
  const { page, errors } = await open('?eval=1&seed=3');
  await page.waitForFunction(() => window.handshakeReady === true);
  const h = (fn, arg) => page.evaluate(fn, arg);
  let st = await h(() => window.handshake.state());
  check('?eval=1 starts a session on the manual clock without a gesture', st.mode === 'paused' && st.clock === 'manual' && st.seconds === 0, JSON.stringify(st));
  await page.waitForTimeout(500);
  st = await h(() => window.handshake.state());
  check('manual clock: time does not pass by itself', st.seconds === 0);

  const r1 = await h(() => window.handshake.perturb([8, 10, 12], { listen: 6 }));
  check('perturb returns a report of the window', r1.window.toSeconds === 6.75 && r1.observable.you.notes === 3 && typeof r1.transcript === 'string', r1.transcript.replace(/\n/g, ' / '));
  check('perturb reports the counterpart\'s response and its decision', r1.response !== null && r1.internal.decisions.length >= 1, JSON.stringify(r1.response));

  // Determinism through the API: the same page state reached twice gives the same report.
  const again = await (async () => {
    const two = await open('?eval=1&seed=3');
    await two.page.waitForFunction(() => window.handshakeReady === true);
    const r = await two.page.evaluate(() => window.handshake.perturb([8, 10, 12], { listen: 6 }));
    return r;
  })();
  check('the same seed and script give the same report', JSON.stringify(again) === JSON.stringify(r1));

  await h(() => window.handshake.bookmark('a'));
  const before = await h(() => window.handshake.state());
  const probe = await h(() => window.handshake.probe({ same: [8, 10, 12], reversed: [12, 10, 8], high: [16, 18, 20] }, { listen: 6 }));
  const after = await h(() => window.handshake.state());
  check('probe runs counterfactuals without moving the session', before.seconds === after.seconds && before.notes.you === after.notes.you && Object.keys(probe.results).length === 4, probe.replies.join(' | '));
  check('probe: silence and a phrase lead to different futures', probe.results['(silence)'].observable.you.notes === 0 && probe.results.same.observable.you.notes === 3);

  const r2 = await h(() => window.handshake.perturb([8, 10, 12], { listen: 6 }));
  const back = await h(() => window.handshake.goto('a'));
  const r3 = await h(() => window.handshake.perturb([8, 10, 12], { listen: 6 }));
  check('goto returns to a bookmark; replaying the same input reproduces the same reply', back.seconds === before.seconds && JSON.stringify(r2.response) === JSON.stringify(r3.response), JSON.stringify(r3.response));
  check('probe predicted what then happened', JSON.stringify(probe.results.same.response) === JSON.stringify(r2.response));

  // Clicking: the reed buttons and the canvas itself, on the manual clock.
  const t0 = (await h(() => window.handshake.state())).seconds;
  await page.click('#eval [data-reed="5"]');
  await page.click('#eval [data-reed="7"]');
  await page.click('#eval [data-advance="5"]');
  const lay = await h(() => window.handshake.layout());
  await page.mouse.click(lay.reeds[9].x, lay.reeds[9].y);
  st = await h(() => window.handshake.state());
  const tr = await h(() => window.handshake.transcript({ last: 6 }));
  check('reed buttons and time buttons drive the manual clock', Math.abs(st.seconds - (t0 + 0.25 + 0.25 + 5 + 0.25)) < 0.011, `${t0} → ${st.seconds}`);
  check('buttons and canvas clicks reach the instrument', /you\s+5 7/.test(tr) && /you\s+9/.test(tr), tr.replace(/\n/g, ' / '));
  const text = await page.evaluate(() => document.querySelector('#eval-readout').textContent);
  check('the panel carries state, statistics and transcript as page text', /manual clock/.test(text) && /answered/.test(text) && /you\s+8 10 12/.test(text));

  const audio = await h(() => window.handshake.hear({ last: 8 }));
  const hasImg = await page.evaluate(() => (document.querySelector('#eval-audio img').getAttribute('src') ?? '').startsWith('data:image/png'));
  check('hear renders audio offline: finite levels, no clipping, a spectrogram', audio.clippedSamples === 0 && audio.peakDbfs < 0 && audio.peakDbfs > -60 && hasImg, `peak ${audio.peakDbfs} dBFS, centroid ${audio.spectralCentroidHz} Hz`);
  const png = await h(() => window.handshake.capture({ maxWidth: 640 }));
  check('capture returns a PNG of the canvas', png.startsWith('data:image/png') && png.length > 5000, `${Math.round(png.length / 1024)} kB`);
  if (shots) await page.screenshot({ path: `${shots}/eval.png` });

  const ens = await h(() => window.handshake.ensemble({ seeds: [1, 2, 3, 4], condition: 'echo', seconds: 60 }));
  const ens2 = await h(() => window.handshake.ensemble({ seeds: [1, 2, 3, 4], condition: 'adaptive', seconds: 60 }));
  check('ensemble separates the echo control from the organism on observable statistics', ens.aggregate.echoRate.mean === 1 && ens2.aggregate.echoRate.mean < 0.6, `echo ${ens.aggregate.echoRate.mean} vs adaptive ${ens2.aggregate.echoRate.mean}`);

  // The session, driven through the API, is an ordinary recording.
  const verified = await page.evaluate(() => {
    const c = window.__handshake.controller;
    const { replay, behaviourDigest, recordingOf } = window.__handshake.lab;
    const rec = recordingOf(c.sim);
    return behaviourDigest(replay(rec).log) === rec.digest;
  });
  check('an evaluator-driven session replays to the same digest', verified);
  check('no console errors (evaluator)', errors.length === 0, errors.join(' | '));
});

// 7. Evaluator: blind, fixtures, real time -------------------------------------
await section('evaluator blind', async () => {
  const { page, errors } = await open('?eval=1&condition=blind&seed=5&play=8,10,12&listen=6');
  await page.waitForFunction(() => window.handshakeReady === true);
  const boot = await page.evaluate(() => window.handshakeBoot);
  const st = await page.evaluate(() => window.handshake.state());
  const text = await page.evaluate(() => document.querySelector('#eval').textContent);
  const kind = await page.evaluate(() => window.__handshake.controller.sim.config.counterpart.kind);
  check('blind: the API and the panel withhold the condition, seed and internals',
    st.condition === 'sealed' && st.seed === 'sealed' && boot.report.internal === 'sealed'
    && (await page.evaluate(() => window.handshake.internals())) === 'sealed' && !text.includes('believes') && /BLIND/.test(text));
  const ended = await page.evaluate(() => window.handshake.end());
  check('blind: ending reveals the counterpart', ended.wasBlind === true && ended.counterpart === kind && ended.condition === kind, ended.counterpart);
  check('no console errors (blind evaluator)', errors.length === 0, errors.join(' | '));
});
await section('evaluator fixture', async () => {
  const { page, errors } = await open('?eval=1&fixture=interruption-and-repair&t=60');
  await page.waitForFunction(() => window.handshakeReady === true);
  let st = await page.evaluate(() => window.handshake.state());
  check('?fixture=…&t=… snaps to a moment in a recording', st.seconds === 60 && st.mode === 'paused' && st.notes.you > 0, JSON.stringify(st.notes));
  const followed = await page.evaluate(() => window.handshake.advance(5));
  const r = await page.evaluate(() => window.handshake.perturb([3, 4, 5], { listen: 4 }));
  st = await page.evaluate(() => window.handshake.state());
  check('advance follows the recording; perturb branches from it', followed.window.toSeconds === 65 && /you\s+3 4 5/.test(r.transcript) && st.seconds === 69.75, `${st.seconds}s`);
  check('no console errors (fixture)', errors.length === 0, errors.join(' | '));
});
await section('evaluator realtime', async () => {
  const { page, errors } = await open('?seed=3');
  const started = await page.evaluate(() => window.handshake.start({ seed: 3, clock: 'realtime' }));
  const t = Date.now();
  const r = await page.evaluate(() => window.handshake.perturb([8, 10, 12], { listen: 2.5 }));
  const wall = (Date.now() - t) / 1000;
  check('real-time clock: perturb takes as long as it says and gets the same reply as the manual clock',
    started.clock === 'realtime' && wall > 3 && wall < 8 && /other\s+12 14 16/.test(r.transcript), `${wall.toFixed(1)} s · ${r.transcript.replace(/\n/g, ' / ')}`);
  check('no console errors (real-time evaluator)', errors.length === 0, errors.join(' | '));
});

// 8. Identity, export/import, marks ------------------------------------------
await section('identity and marks', async () => {
  const { page, errors } = await open('?eval=1&seed=3');
  await page.waitForFunction(() => window.handshakeReady === true);
  const h = (fn, arg) => page.evaluate(fn, arg);

  const id = await h(() => window.handshake.identity());
  check('the build states its version, source revision and simulation identity', /^\d+\.\d+\.\d+$/.test(id.build.app) && /^[0-9a-f]{40}$/.test(id.build.commit) && id.sim.behaviour >= 1 && /^[0-9a-f]{8}$/.test(id.sim.params), `v${id.build.app} ${id.build.commit.slice(0, 7)}${id.build.dirty ? '+dirty' : ''} · behaviour ${id.sim.behaviour} · params ${id.sim.params}`);
  const self = await h(() => window.handshake.selfCheck());
  check('self-check: this browser reproduces the reference behaviour fingerprint', self.ok === true, `${self.measured.fingerprint} vs ${self.expected?.fingerprint}`);

  // The same script as section 6, but with every diagnostic view opened along the way.
  await page.keyboard.press('o');
  const reports = [];
  for (const tab of ['motifs', 'conventions', 'policy', 'frames', 'log', 'marks', 'session', 'inspect']) {
    await page.click(`[data-tab="${tab}"]`);
    if (reports.length < 3) reports.push(await h(() => window.handshake.perturb([8, 10, 12], { listen: 6 })));
  }
  const plain = await (async () => {
    const two = await open('?eval=1&seed=3');
    await two.page.waitForFunction(() => window.handshakeReady === true);
    const out = [];
    for (let i = 0; i < 3; i++) out.push(await two.page.evaluate(() => window.handshake.perturb([8, 10, 12], { listen: 6 })));
    return out;
  })();
  check('opening the observatory and every tab does not change what the organism does', JSON.stringify(reports) === JSON.stringify(plain) && reports.length === 3);

  const before = await h(() => window.handshake.exportRecording());
  const m1 = await h(() => window.handshake.mark('I thought it was waiting for me to finish.'));
  await h(() => window.handshake.mark(undefined, 4.5));
  await h(() => window.handshake.annotate('@m2', 'It repeated something I played earlier.'));
  await page.keyboard.press('m');
  const marks = await h(() => window.handshake.marks());
  check('marks get short stable ids, at the moment given, by API and by the M key', m1.ref === '@m1' && marks.map((m) => m.id).sort().join() === 'm1,m2,m3' && marks.find((m) => m.id === 'm2').atSeconds === 4.5, marks.map((m) => `${m.ref}@${m.atSeconds}s`).join(' '));
  const after = await h(() => window.handshake.exportRecording());
  check('marking leaves inputs and the behavioural digest unchanged', after.digest === before.digest && JSON.stringify(after.inputs) === JSON.stringify(before.inputs) && after.annotations.marks.length === 3 && before.annotations === undefined, after.digest);
  check('a new recording carries schema, simulation and build identity', after.version === 2 && after.sim.behaviour === id.sim.behaviour && after.build.commit === id.build.commit && typeof after.meta.engine === 'string');

  await page.click('[data-tab="marks"]');
  await page.waitForTimeout(350);
  const listed = await page.evaluate(() => [...document.querySelectorAll('.obs-marks [data-mark]')].map((a) => a.textContent));
  await page.click('.obs-marks [data-mark="m2"]');
  const at = await h(() => window.handshake.state());
  check('the observatory lists marks and seeks to one on click', listed.length === 3 && at.seconds === 4.5 && at.mode === 'paused', `${listed.join(' ')} → ${at.seconds}s`);
  await page.fill('.obs-marks [data-note="m3"]', 'typed in the observatory');
  await page.keyboard.press('Enter');
  check('a note typed in the observatory is kept', (await h(() => window.handshake.marks())).find((m) => m.id === 'm3').note === 'typed in the observatory');

  const text = await h(() => window.handshake.exportRecording({ text: true }));
  const audit = await h(() => window.handshake.exportRecording({ audit: true }));
  check('audit export: verified, with regenerated events, decisions and annotated marks', audit.format === 'handshake-audit' && audit.verification.status === 'reproduced' && audit.regenerated.counts.decision >= 3 && audit.marks.length === 3 && audit.session.clock.tickHz === 100 && audit.recording.digest === after.digest, `${audit.regenerated.events.length} events, ${Math.round(JSON.stringify(audit).length / 1024)} kB vs recording ${Math.round(text.length / 1024)} kB`);

  // Round trip into a fresh page.
  const brief = (a) => JSON.stringify([a.next, a.marks.map((m) => [m.id, m.tick, m.note ?? null, m.createdAt ?? null])]);
  const fresh = await open('?eval=1&seed=99');
  await fresh.page.waitForFunction(() => window.handshakeReady === true);
  const f = (fn, arg) => fresh.page.evaluate(fn, arg);
  const imported = await f((t) => window.handshake.importRecording(t), text);
  const back = await f(() => window.handshake.exportRecording());
  check('export → import in a fresh page: reproduced, with every mark and note intact', imported.assessment.status === 'reproduced' && imported.seed === 3 && back.digest === after.digest && brief(back.annotations) === brief((await h(() => window.handshake.exportRecording())).annotations) && back.annotations.marks.length === 3, imported.assessment.headline);
  const fromAudit = await f((a) => window.handshake.importRecording(a), audit);
  check('an audit export can itself be imported', fromAudit.assessment.status === 'reproduced');
  const gone = await f(() => window.handshake.gotoMark('m1'));
  check('gotoMark seeks to the marked moment in an imported record', gone.seconds === m1.atSeconds && gone.mode === 'paused');

  // Deliberately altered files.
  const altered = JSON.parse(text);
  altered.inputs[0].reed = (altered.inputs[0].reed + 3) % 21;
  const bad = await f((r) => window.handshake.importRecording(r), altered);
  await fresh.page.keyboard.press('o');
  await fresh.page.waitForTimeout(400);
  const badge = await fresh.page.evaluate(() => { const el = document.querySelector('[data-el="caveat"]'); return { hidden: el.hidden, text: el.textContent }; });
  check('an altered recording opens only as an exploratory replay, and the observatory says so', bad.assessment.status === 'digest-mismatch' && bad.exploratory === true && !badge.hidden && /exploratory replay/.test(badge.text), `${bad.assessment.status} · "${badge.text}"`);
  if (shots) await fresh.page.screenshot({ path: `${shots}/exploratory.png` });
  const other = await f((t) => { const r = JSON.parse(t); r.sim.behaviour += 1; r.digest = '0badc0de'; return window.handshake.importRecording(r).assessment; }, text);
  check('a recording from a different simulation behaviour is identified as such', other.status === 'sim-mismatch' && other.identity === 'mismatch' && /behaviour version/.test(other.detail.join(' ')), other.headline);
  const refused = await f((t) => { const r = JSON.parse(t); r.version = 99; try { window.handshake.importRecording(r); return 'accepted'; } catch (e) { return e.message; } }, text);
  const stillThere = await f(() => window.handshake.state());
  check('an unsupported schema is refused and the open session is left alone', /unsupported recording schema 99/.test(refused) && stillThere.compatibility === 'sim-mismatch', refused);

  const legacy = await f(() => window.handshake.load('turn-taking', 30));
  await fresh.page.click('[data-tab="session"]');
  await fresh.page.waitForTimeout(400);
  const panel = await fresh.page.evaluate(() => ({ body: document.querySelector('.obs-body').innerText, badge: document.querySelector('[data-el="caveat"]').textContent }));
  check('a bundled schema-1 recording is shown as reproduced with unknown provenance', legacy.compatibility === 'legacy-reproduced' && /provenance unknown/.test(panel.badge) && /not recorded/.test(panel.body), panel.badge);
  check('the observatory Session tab gives the build identity and a self-check', new RegExp(id.build.commit.slice(0, 12)).test(panel.body) && /simulation behaviour/i.test(panel.body));
  await fresh.page.click('[data-do="selfcheck"]');
  await fresh.page.waitForTimeout(400);
  check('self-check from the observatory passes', /✓ [0-9a-f]{8}/.test(await fresh.page.evaluate(() => document.querySelector('.obs-body').innerText)));
  if (shots) await fresh.page.screenshot({ path: `${shots}/session-tab.png` });
  check('no console errors (identity and marks)', errors.length === 0 && fresh.errors.length === 0, [...errors, ...fresh.errors].join(' | '));
});

// 9. Marking during performance -------------------------------------------------
await section('marking while playing', async () => {
  const { page, errors } = await open('?condition=blind&seed=5');
  await begin(page);
  const text0 = await page.evaluate(() => document.body.innerText);
  await page.waitForTimeout(300);
  await page.keyboard.press('m');
  await page.waitForTimeout(150);
  const s = await page.evaluate(() => ({ marks: window.handshake.marks(), flashed: document.getElementById('menu-dot').classList.contains('marked'), mode: window.handshake.state().mode, text: document.body.innerText }));
  check('M places a mark during a live blind session without pausing it or putting words on screen', s.marks.length === 1 && s.marks[0].tick > 20 && s.flashed && s.mode === 'live' && s.text === text0, JSON.stringify(s.marks[0]));
  await page.click('#menu-dot'); await page.click('#menu [data-action="mark"]');
  check('the corner menu offers the same for touch screens', (await page.evaluate(() => window.handshake.marks().length)) === 2);
  const sealed = await page.evaluate(() => { try { window.handshake.exportRecording(); return 'exported'; } catch (e) { return e.message; } });
  check('a blind session cannot be exported through the evaluator API until it is ended', /sealed/.test(sealed), sealed);
  const ended = await page.evaluate(() => { window.handshake.end(); const r = window.handshake.exportRecording(); return { marks: r.annotations.marks.length, blind: r.meta.blind, status: window.handshake.verify().status }; });
  check('after ending, the recording has the marks made while blind and verifies', ended.marks === 2 && ended.blind === true && ended.status === 'reproduced', JSON.stringify(ended));
  check('no console errors (marking)', errors.length === 0, errors.join(' | '));
});

// 10. Ghost Twin ---------------------------------------------------------------
await section('ghost twin', async () => {
  const { page, errors } = await open('?seed=7');
  await begin(page);
  await page.evaluate(() => window.handshake.load('turn-taking'));
  const gv = () => page.evaluate(() => window.handshake.ghostView());
  const key = async (k, wait = 60) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  await key('o', 200); await key('g', 500);
  let v = await gv();
  check('G opens the Ghost comparison on the recording under review: Original and Frozen policy values', v.open && v.ready && v.variants.join() === 'original,frozen-policy' && v.reference === 'original', JSON.stringify({ ready: v.ready, problem: v.problem, variants: v.variants }));
  check('it opens paused just before the first clearly different note', !v.playing && v.firstDivergenceSeconds === 42.7 && Math.abs(v.seconds - 41.2) < 0.02, `first ${v.firstDivergenceSeconds}s, playhead ${v.seconds}s`);
  const painted = await page.evaluate(() => { const c = document.querySelector('.ghost-lanes'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return { n, w: c.width, h: c.height, text: document.querySelector('.ghost-headline').innerText }; });
  check('the lanes are drawn and the summary says in words when the twins part', painted.n > 2000 && /0:42\.70/.test(painted.text) && /alternate history/i.test(painted.text), `${painted.n} px of ${painted.w}×${painted.h}`);
  const sessionTick = await page.evaluate(() => window.__handshake.controller.sim.tick);

  await key('Space', 1500);
  v = await gv();
  check('Space plays: the playhead follows the audio clock', v.playing && v.seconds > 42.2 && v.seconds < 43.3, `${v.seconds}s after 1.5 s`);
  const voices = await page.evaluate(() => window.__handshake.voices());
  check('notes are sounding through the instrument\'s audio', voices > 0, `${voices} voices`);
  await key('2');
  let w = await gv();
  check('2 switches the ear to the other twin without moving the playhead', w.hearing.join() === 'frozen-policy' && w.mix.tracks[0].common === 0 && w.mix.tracks[1].common === 1 && w.playing && w.seconds >= v.seconds && w.seconds - v.seconds < 0.6, JSON.stringify(w.mix.tracks));
  await key('x'); w = await gv();
  check('X switches back', w.hearing.join() === 'original' && w.mix.tracks[0].common === 1 && w.mix.tracks[1].common === 0);
  await key('s'); w = await gv();
  check('S puts one twin on each side, both turned down', w.mode === 'split' && w.mix.tracks[0].pan < -0.5 && w.mix.tracks[1].pan > 0.5 && w.mix.tracks[0].common < 1 && w.mix.tracks[0].common === w.mix.tracks[1].common, JSON.stringify(w.mix.tracks));
  await key('u'); w = await gv();
  check('U leaves only the notes without a partner', w.mode === 'difference' && w.mix.tracks.every((t) => t.common === 0 && t.own > 0), JSON.stringify(w.mix.tracks));
  await key('u'); await key('h'); w = await gv();
  check('H mutes the shared human performance', w.mode === 'solo' && w.humanMuted && w.mix.human === 0);
  await key('h');
  await key('d', 120); w = await gv();
  check('D returns to just before where they part', Math.abs(w.seconds - 41.2) < 0.5, `${w.seconds}s`);
  await key('.', 120); const next = await gv();
  await key('.', 120); const next2 = await gv();
  await key(',', 120); const back = await gv();
  check('. and , walk the stretches that differ', Math.abs(next.seconds - (v.divergences[1] - 1.5)) < 0.5 && Math.abs(next2.seconds - (v.divergences[2] - 1.5)) < 0.5 && Math.abs(back.seconds - (v.divergences[1] - 1.5)) < 0.6, `${next.seconds} → ${next2.seconds} → ${back.seconds}; passages at ${v.divergences.slice(0, 4).join(', ')}`);
  await key('l', 100); const looped = await gv();
  await page.waitForTimeout(1200); const inLoop = await gv();
  check('L loops the passage under the playhead', looped.loop && inLoop.playing && inLoop.seconds >= looped.loop.from - 0.05 && inLoop.seconds <= looped.loop.to + 0.05, JSON.stringify(looped.loop));
  await key('l');

  // Acceptance 8: hammer the transport and listening controls, then see what is left behind.
  const before = await page.evaluate(() => window.handshake.ghost().observations.twins.map((t) => t.digest));
  const moves = ['ArrowLeft', 'ArrowRight', 'x', 's', 'u', '1', '2', 'l', '.', ',', 'd', 'h', 'Shift+ArrowRight', 'Shift+ArrowLeft', 'Space', 'Space'];
  let seed = 11;
  for (let i = 0; i < 160; i++) { seed = (seed * 48271) % 2147483647; await page.keyboard.press(moves[seed % moves.length]); if (i % 8 === 0) await page.waitForTimeout(40); }
  await page.waitForTimeout(300);
  const peak = await page.evaluate(() => window.__handshake.voices());
  v = await gv();
  if (v.playing) await key('Space');
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => ({ voices: window.__handshake.voices(), digests: window.handshake.ghost().observations.twins.map((t) => t.digest), tick: window.__handshake.controller.sim.tick, verify: window.handshake.verify().status, view: window.handshake.ghostView() }));
  check('after 160 rapid seeks, loops and switches and a pause, no voice is left sounding', after.voices === 0, `${peak} voices in the thick of it, ${after.voices} two and a half seconds after pausing`);
  check('…the twins are what they were, and the session under review has not moved', after.digests.join() === before.join() && after.tick === sessionTick && /reproduced$/.test(after.verify), `${after.digests.join(' ')} · session tick ${after.tick} · ${after.verify}`);
  if (after.view.loop) await key('l');
  if (after.view.mode !== 'solo') await key(after.view.mode === 'split' ? 's' : 'u');
  if (after.view.humanMuted) await key('h');

  await page.click('.ghost-more summary'); await page.click('.ghost-more [data-variant="redraw"]'); await page.waitForTimeout(300);
  await key('3'); v = await gv();
  check('a third twin can be added and heard: the dice-only control', v.variants.join() === 'original,frozen-policy,redraw' && v.hearing.join() === 'redraw' && v.compared === 'redraw', JSON.stringify(v.variants));
  await key('d', 100); await key('Enter', 250);
  const evidence = await page.evaluate(() => ({ tab: window.handshake.ghostView().tab, text: document.querySelector('.ghost-body').innerText }));
  check('Enter opens the evidence for the decision at the playhead, with its local counterfactual', evidence.tab === 'decision' && /Local counterfactual/i.test(evidence.text) && /same random draw/i.test(evidence.text), evidence.text.slice(0, 90).replace(/\n/g, ' '));
  const recipe = await page.evaluate(() => {
    const file = window.handshake.ghost({ variants: ['original', 'frozen-policy', 'no-conventions', 'redraw'] });
    const recording = window.handshake.exportRecording();
    const again = window.__handshake.lab.ghost.verifyComparison(JSON.parse(JSON.stringify(file)), recording);
    const tampered = JSON.parse(JSON.stringify(file)); tampered.observations.twins[1].digest = '00000000';
    return { format: file.format, bytes: JSON.stringify(file).length, recordingBytes: JSON.stringify(recording).length, embedded: file.source.recording != null, ok: again.ok, failed: again.checks.filter((c) => !c.ok).map((c) => c.name), tamperedOk: window.__handshake.lab.ghost.verifyComparison(tampered, recording).ok, caveats: file.caveats.length, landmark: file.derived?.pairs?.[0]?.landmarks?.find((l) => l.kind === 'audible')?.seconds };
  });
  check('handshake.ghost() returns a recipe that can be re-made from the recording, and a tampered one is caught', recipe.format === 'handshake-comparison' && recipe.ok && !recipe.tamperedOk && !recipe.embedded && recipe.caveats > 3, JSON.stringify(recipe));
  const cf = await page.evaluate(() => window.handshake.counterfactual({ atSeconds: 41.8 }));
  check('handshake.counterfactual() recomputes one recorded decision with the same draw', cf.computable && cf.selfCheck && cf.changed === true && cf.recorded.strategy === 'extend' && cf.counterfactual.strategy === 'vary', JSON.stringify({ at: cf.atSeconds, recorded: cf.recorded?.strategy, counterfactual: cf.counterfactual?.strategy }));
  if (shots) await page.screenshot({ path: `${shots}/ghost-twin.png` });

  await key('g', 300);
  const left = await page.evaluate(() => ({ view: window.handshake.ghostView(), contexts: window.handshake.commands().map((c) => c.context), tick: window.__handshake.controller.sim.tick, obs: window.__handshake.observatory.view }));
  check('G returns to the session view, where the session is as it was left', !left.view.open && left.obs === 'session' && left.contexts.includes('session') && !left.contexts.includes('ghost') && left.tick === sessionTick);

  // A session there is nothing to compare: say so instead of failing.
  await page.evaluate(() => window.handshake.start({ condition: 'echo', seed: 2 }));
  await page.evaluate(() => window.handshake.perturb([3, 5, 7], { listen: 4 }));
  await key('g', 300);
  const none = await page.evaluate(() => ({ view: window.handshake.ghostView(), text: document.querySelector('.ghost-source').innerText, api: (() => { try { window.handshake.ghost(); return 'ran'; } catch (e) { return e.message; } })() }));
  check('a session without the adaptive organism is declined with a reason, in the panel and in the API', none.view.open && !none.view.ready && /adaptive/i.test(none.view.problem) && /adaptive/i.test(none.text) && /adaptive/i.test(none.api), none.view.problem);
  await page.click('.ghost-source [data-fixture*="interruption"]'); await page.waitForTimeout(500);
  v = await gv();
  check('a bundled recording can be opened from there', v.ready && v.firstDivergenceSeconds > 0, `first difference at ${v.firstDivergenceSeconds}s`);
  await page.click('.ghost-source [data-fixture*="alone"]'); await page.waitForTimeout(500);
  await key('2', 200); // compare the Original with Frozen policy values (the dice control is still loaded as twin 3)
  const nothing = await page.evaluate(() => ({ view: window.handshake.ghostView(), text: document.querySelector('.ghost-headline').innerText, keys: window.handshake.commands().filter((c) => c.id.startsWith('ghost.jump')).map((c) => [c.id, c.available, c.reason]) }));
  check('a session in which the intervention changed no note says so, and the divergence keys say there is nowhere to go', nothing.view.ready && nothing.view.divergences.length === 0 && /exactly the same notes/.test(nothing.text) && nothing.keys.filter((k) => k[0] !== 'ghost.jump.first').every((k) => k[1] === false && /no stretch differs/.test(k[2])), nothing.text.split('\n')[0].slice(0, 150));
  check('no console errors (ghost twin)', errors.length === 0, errors.join(' | '));
});

// 11. Keylight -----------------------------------------------------------------
await section('keylight', async () => {
  const { page, errors } = await open('?seed=3');
  const commands = () => page.evaluate(() => window.handshake.commands());
  const strip = () => page.evaluate(() => { const el = document.getElementById('keylight'); return { hidden: el.hidden, shift: el.classList.contains('shift'), chips: [...el.querySelectorAll('[data-id]')].map((c) => ({ id: c.dataset.id, off: c.classList.contains('off'), text: c.querySelector('span').textContent })), notice: el.querySelector('.kl-notice')?.textContent ?? null }; });
  const key = async (k, wait = 80) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  await key('?');
  check('before the session begins there are no commands and no overlay', (await commands()).length === 0 && (await strip()).hidden);
  await begin(page);
  await page.waitForTimeout(2600);
  const words = await page.evaluate(() => document.body.innerText.trim());
  let list = await commands();
  check('while playing, the overlay stays out of sight and the page gains no words (only the faded introductory "touch" is in the document)', (await strip()).hidden && words === 'touch' && list.map((c) => c.id).join() === 'mark,observatory.toggle,view.treatment,keys.toggle,dismiss', JSON.stringify(words.slice(0, 40)));
  await key('?', 150);
  let s = await strip(); list = await commands();
  const agree = (s, list) => { const shown = list.filter((c) => !c.shadowed && c.keys.length); return s.chips.length === shown.length && s.chips.every((chip, i) => chip.id === shown[i].id && chip.off === !shown[i].available && chip.text === shown[i].label); };
  check('? pins the overlay; it shows exactly what handshake.commands() reports', !s.hidden && agree(s, list), s.chips.map((c) => c.id).join(' '));
  await key('o', 250);
  s = await strip(); list = await commands();
  check('opening the Observatory changes the commands, and the overlay follows', agree(s, list) && list.some((c) => c.id === 'session.play') && list.find((c) => c.id === 'session.play').label === 'pause');
  await key('Space', 150);
  s = await strip(); list = await commands();
  const mode = await page.evaluate(() => window.__handshake.controller.mode);
  check('Space pauses, and its label becomes "play"', mode === 'paused' && list.find((c) => c.id === 'session.play').label === 'play' && s.chips.find((c) => c.id === 'session.play').text === 'play');

  // Acceptance 9: what is shown agrees with what the keys do.
  const branch = list.find((c) => c.id === 'session.branch');
  await key('b', 150);
  s = await strip();
  const stillPaused = await page.evaluate(() => ({ mode: window.__handshake.controller.mode, branched: !!window.__handshake.controller.branchedFrom }));
  check('a command shown as unavailable does nothing when its key is pressed, and says why', !branch.available && /reviewing/.test(branch.reason) && stillPaused.mode === 'paused' && !stillPaused.branched && s.notice === branch.reason, `${branch.reason} / ${s.notice}`);
  const probe = await page.evaluate(async () => {
    const h = window.__handshake; const rows = [];
    const snap = () => JSON.stringify({ tick: h.controller.sim.tick, mode: h.controller.mode, follow: h.observatory.following, marks: h.controller.annotations.marks.length, view: h.observatory.view, open: h.observatory.open, pinned: h.keyOverlay.pinned, treatment: h.stage.settings.treatment });
    for (const listed of window.handshake.commands()) {
      // Availability is read again just before each key: an earlier key may have changed what is possible.
      const c = window.handshake.commands().find((x) => x.id === listed.id);
      if (!c) continue;
      // Not probed: commands that would leave this view, and zooming (which changes only the timeline's scale).
      if (['observatory.toggle', 'keys.toggle', 'dismiss', 'ghost.open', 'session.play', 'session.zoom.in', 'session.zoom.out'].includes(c.id) || c.shadowed) continue;
      const before = snap();
      const binding = c.keys[0]; const shift = binding.startsWith('Shift+'); const base = shift ? binding.slice(6) : binding;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: base === 'Space' ? ' ' : base, shiftKey: shift, bubbles: true }));
      rows.push({ id: c.id, available: c.available, changed: snap() !== before });
    }
    return rows;
  });
  const wrong = probe.filter((r) => r.available !== r.changed);
  check('every listed key changes something exactly when it is listed as available', probe.length >= 8 && wrong.length === 0, wrong.length ? JSON.stringify(wrong) : `${probe.length} commands: ${probe.filter((r) => r.available).length} available, ${probe.filter((r) => !r.available).length} not`);

  const marks = () => page.evaluate(() => window.handshake.marks().length);
  let n = await marks();
  await page.keyboard.down('m'); await page.keyboard.down('m'); await page.keyboard.down('m'); await page.keyboard.up('m');
  check('holding M marks once: commands repeat only if they ask to', (await marks()) === n + 1);
  // (The probe above branched the session at its beginning; open a recording to have somewhere to go back from.)
  await page.evaluate(() => window.handshake.load('turn-taking', 60));
  const t0 = await page.evaluate(() => window.__handshake.controller.sim.tick);
  await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.up('ArrowLeft');
  const t1 = await page.evaluate(() => window.__handshake.controller.sim.tick);
  check('holding ← repeats', t0 >= 300 && t0 - t1 === 300, `${t0} → ${t1}`);
  n = await marks();
  await key('Meta+m'); await key('Control+m'); await key('Alt+m');
  check('⌘ / Ctrl / Alt combinations are left to the browser and the system', (await marks()) === n);
  await page.click('#observatory [data-tab="session"]'); await page.waitForTimeout(200);
  await page.focus('#observatory .obs-body input[type="number"]'); await page.keyboard.press('m'); await page.keyboard.press('Space');
  const typed = await page.evaluate(() => ({ marks: window.handshake.marks().length, mode: window.__handshake.controller.mode }));
  check('keys typed into a field are not commands', typed.marks === n && typed.mode === 'paused', JSON.stringify(typed));
  await page.evaluate(() => document.activeElement.blur());
  await page.click('#keylight [data-id="mark"]');
  check('a key cap can be tapped instead (touch)', (await marks()) === n + 1);

  await key('?', 120);
  check('? again hides it', (await strip()).hidden);
  await page.keyboard.down('Shift'); await page.waitForTimeout(550);
  s = await strip();
  check('holding Shift reveals the overlay and lights what Shift leads to', !s.hidden && s.shift && s.chips.some((c) => c.id === 'session.start'));
  await page.keyboard.up('Shift'); await page.waitForTimeout(80);
  check('…and letting go hides it again', (await strip()).hidden);
  await page.keyboard.down('Shift'); await page.waitForTimeout(550);
  await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.waitForTimeout(80);
  check('a modifier held when the window loses focus is forgotten', (await strip()).hidden);
  await page.keyboard.up('Shift');
  check('no console errors (keylight)', errors.length === 0, errors.join(' | '));

  // Hidden conditions: the listing must be the same whatever the counterpart is.
  const listings = [];
  const kinds = [];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const b = await open(`?condition=blind&seed=${seed}`);
    await begin(b.page);
    await b.page.keyboard.press('?'); await b.page.keyboard.press('o'); await b.page.waitForTimeout(200);
    await b.page.keyboard.press('g'); await b.page.keyboard.press('Space'); await b.page.waitForTimeout(100);
    listings.push(await b.page.evaluate(() => JSON.stringify({ commands: window.handshake.commands().map(({ recent, ...c }) => c), strip: [...document.querySelectorAll('#keylight [data-id]')].map((c) => c.outerHTML.replace(/ recent/g, '')), ghost: window.handshake.ghostView(), api: (() => { try { window.handshake.ghost(); return 'ran'; } catch (e) { return e.message; } })(), panel: document.getElementById('observatory').innerText })));
    kinds.push(await b.page.evaluate(() => window.__handshake.controller.sim.config.counterpart.kind));
  }
  const distinct = new Set(kinds).size;
  const first = JSON.parse(listings[0]);
  check('in blind sessions the commands, the overlay and the sealed panel are identical whatever the counterpart', new Set(listings).size === 1 && distinct >= 3 && first.ghost.sealed === true && /sealed/.test(first.api) && !first.commands.some((c) => c.context !== 'play'), `${listings.length} sessions over ${distinct} hidden conditions (${[...new Set(kinds)].join(', ')}); ${first.commands.length} commands`);
});

// 12. Hosting ------------------------------------------------------------------
check(`every request stayed inside ${new URL(base).pathname} and succeeded`, strays.length === 0 && site.misses.length === 0, [...new Set([...strays, ...site.misses.map((m) => 'server 404: ' + m)])].slice(0, 6).join(' | '));

// The picture: treatments, what it may know, seeking, fallback, blind ---------
await section('afterimage', async () => {
  // Each page here animates; under software WebGL (CI) several at once starve one another. Close each when done.
  const done = (...handles) => Promise.all(handles.map((h) => h.context.close().catch(() => {})));
  const at = (page, seconds) => page.evaluate((sec) => { const h = window.__handshake; h.controller.seek(Math.round(sec * 100)); h.redraw(); return window.handshake.visual(); }, seconds);
  // What a visitor gets by default depends on the machine: Afterimage where WebGL2 has a GPU behind it; the
  // classic picture, with the reason stated, where WebGL would be drawn in software (a CI runner).
  const plain = await open('?seed=5');
  await begin(plain.page);
  let v = await plain.page.evaluate(() => window.handshake.visual());
  const software = v.treatment === 'classic';
  check('by default: Afterimage where there is a GPU; otherwise the classic picture, saying why', software ? /software/i.test(v.fallback ?? '') && plain.errors.length === 0 : v.treatment === 'afterimage' && v.fallback === null, software ? v.fallback : v.renderer.backend);
  await done(plain);
  // From here Afterimage is asked for by name, so that it is exercised on either kind of machine.
  const A = software ? '&renderer=afterimage&quality=low' : '';
  const { page, errors } = await open('?seed=5' + A);
  await begin(page);
  v = await page.evaluate(() => window.handshake.visual());
  const glShown = () => page.evaluate(() => !document.getElementById('stage-gl').hidden);
  check('the afterimage picture is drawn with WebGL2', v.treatment === 'afterimage' && /webgl2/i.test(v.renderer.backend) && v.fallback === null && (await glShown()), `${v.renderer.backend}; quality ${v.qualityInUse}`);
  check('a new session starts with the theatrical policy and an empty scene', v.policy === 'theatrical' && v.census.past === 0 && v.census.intended === 0 && v.census.abandoned === 0);

  // The demonstration: the facts in the picture at each moment, read back.
  const loaded = await page.evaluate(() => window.handshake.load('afterimage', 0));
  const marks = await page.evaluate(() => window.handshake.marks());
  const digest = await page.evaluate(() => window.handshake.verify());
  check('the demonstration loads, carries its marks, and verifies', marks.length >= 6 && digest.status === 'reproduced' && digest.digest.match === true && digest.digest.recorded === 'c5b56dff', `${loaded.compatibility}; ${digest.status} ${digest.digest.replayed}`);
  const before = await at(page, 17.5);
  const preparing = await at(page, 18.3);
  const interrupted = await at(page, 18.9);
  const later = await at(page, 30);
  check('before the organism decides, nothing of its answer is in the picture (no knowledge of the future, even in a recording)', before.census.intended === 0 && before.census.abandoned === 0 && before.tally.intended === 0 && before.tally.abandoned === 0, JSON.stringify(before.census).slice(0, 160));
  check('once decided, the answer is there as intentions before any of it sounds', preparing.census.intended + preparing.census.committed >= 6 && preparing.tally.intended >= 4 && preparing.census.abandoned === 0, `intended ${preparing.census.intended}, committed ${preparing.census.committed}`);
  check('after the interruption the unplayed notes are drawn as given up, with debris', interrupted.census.abandoned === 5 && interrupted.tally.abandoned === 5 && interrupted.tally.debris > 0 && interrupted.census.intended === 0, `abandoned ${interrupted.census.abandoned}, energy ${interrupted.census.abandonedEnergy}, debris ${interrupted.tally.debris}`);
  check('…and are gone once the afterimage has faded', later.census.abandoned === 0 && later.tally.debris === 0);
  const again = await at(page, 17.5);
  const strip = ({ census, tally }) => JSON.stringify({ census, tally });
  check('seeking back leaves no remnant of the future it came from', strip(again) === strip(before), strip(again).slice(0, 140));
  const there = await at(page, 18.9);
  check('…and a moment is drawn the same however it was reached', strip(there) === strip(interrupted));
  // Branching: touch during the preparation; the recording's future must not remain.
  await at(page, 18.3);
  await page.evaluate(() => window.handshake.play([3], { gap: 0.1 }));
  const branched = await page.evaluate(() => { window.__handshake.redraw(); return { v: window.handshake.visual(), s: window.handshake.state() }; });
  check('a branch keeps only its own history', branched.v.census.plans.every((p) => p.decidedAtSeconds <= branched.s.seconds + 0.001) && branched.v.census.past >= 1, `${branched.v.census.plans.length} plans at ${branched.s.seconds}s`);

  // Treatments: switching is presentation only.
  const p2 = await open('?seed=5' + A);
  await begin(p2.page);
  await p2.page.evaluate(() => window.handshake.load('afterimage', 19));
  const identity = () => p2.page.evaluate(() => JSON.stringify(window.handshake.identity()));
  const id0 = await identity();
  const seen = [];
  for (let i = 0; i < 6; i++) { await p2.page.keyboard.press('v'); await p2.page.waitForTimeout(60); seen.push(await p2.page.evaluate(() => { window.__handshake.redraw(); const r = window.handshake.visual(); return `${r.treatment}:${!document.getElementById('stage-gl').hidden}:${r.census.abandoned}`; })); }
  check('V switches between the pictures, repeatedly, each showing the same facts', seen.join(' ') === 'classic:false:5 afterimage:true:5 classic:false:5 afterimage:true:5 classic:false:5 afterimage:true:5', seen.join(' '));
  check('…and the session is untouched by it', (await identity()) === id0);
  const shot = await p2.page.evaluate(() => { const url = window.handshake.capture({ maxWidth: 400 }); return new Promise((resolve) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) lit++; resolve({ w: img.width, h: img.height, lit }); }; img.src = url; }); });
  check('capture() returns the picture that is on screen, not a blank canvas', shot.w === 400 && shot.lit > 200, JSON.stringify(shot));
  for (let i = 0; i < 4; i++) await p2.page.evaluate((seed) => { window.handshake.start({ seed }); window.handshake.play([4, 9], { gap: 0.2 }); }, 20 + i);
  await p2.page.waitForTimeout(200);
  const restarted = await p2.page.evaluate(() => { window.__handshake.redraw(); return window.handshake.visual(); });
  check('restarting repeatedly leaves one clean scene', restarted.treatment === 'afterimage' && restarted.census.past <= 4 && restarted.census.abandoned === 0 && restarted.renderer.contextLosses === 0, JSON.stringify(restarted.census).slice(0, 120));
  // Losing the WebGL context (a GPU reset, a backgrounded phone tab) and getting it back.
  const lost = await p2.page.evaluate(async () => {
    const ext = document.getElementById('stage-gl').getContext('webgl2').getExtension('WEBGL_lose_context');
    if (!ext) return null;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    ext.loseContext(); await wait(300);
    window.handshake.play([5], { gap: 0.1 });
    const during = window.__handshake.stage.stats().renderer.backend;
    ext.restoreContext(); await wait(400);
    window.__handshake.redraw();
    const r = window.handshake.visual();
    return { during, treatment: r.treatment, losses: r.renderer.contextLosses, fallback: r.fallback, segments: r.renderer.segments };
  });
  check('a lost WebGL context is survived: the session goes on and the picture returns', lost === null || (lost.treatment === 'afterimage' && lost.losses === 1 && lost.fallback === null && lost.segments > 0), JSON.stringify(lost));
  check('no console errors (afterimage)', errors.length === 0 && p2.errors.length === 0, [...errors, ...p2.errors].join(' | '));
  await done({ context: page.context() }, p2);

  // Settings from the address; the classic picture; reduced motion.
  const classic = await open('?seed=5&renderer=classic');
  await begin(classic.page);
  v = await classic.page.evaluate(() => window.handshake.visual());
  check('?renderer=classic gives the Canvas 2D picture and never creates a WebGL context', v.treatment === 'classic' && /2d/i.test(v.renderer.backend) && !(await classic.page.evaluate(() => !document.getElementById('stage-gl').hidden)), v.renderer.backend);
  const reduced = await open('?seed=5&renderer=afterimage&quality=low', undefined, { reducedMotion: 'reduce' });
  await begin(reduced.page);
  v = await reduced.page.evaluate(() => window.handshake.visual());
  check('the system’s reduced-motion setting is honoured, and ?quality=low is used', v.treatment === 'afterimage' && v.reducedMotion === true && v.qualityInUse === 'low', `${v.qualityInUse}, reduced ${v.reducedMotion}`);
  check('no console errors (classic, reduced)', classic.errors.length === 0 && reduced.errors.length === 0, [...classic.errors, ...reduced.errors].join(' | '));
  await done(classic, reduced);

  // No WebGL2: the instrument must still be there.
  const none = await open('?seed=5', undefined, { init: () => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : real.call(this, kind, ...rest); }; } });
  await begin(none.page);
  const p = await point(none.page, 6);
  await none.page.mouse.click(p.x, p.y); await none.page.waitForTimeout(300);
  v = await none.page.evaluate(() => window.handshake.visual());
  const played = await state(none.page);
  check('without WebGL2 the classic picture takes over, says why, and the instrument plays', v.treatment === 'classic' && typeof v.fallback === 'string' && v.fallback.length > 10 && played.human.length === 1 && none.errors.length === 0, `${v.fallback} ${none.errors.join(' | ')}`);
  await done(none);

  // The demonstration link.
  const demo = await open('?demo=afterimage');
  const idle = await demo.page.evaluate(() => window.__handshake.controller.sim.tick);
  await begin(demo.page); await demo.page.waitForTimeout(600);
  const playing = await demo.page.evaluate(() => { const c = window.__handshake.controller; return { mode: c.mode, tick: c.sim.tick, marks: window.handshake.marks().length }; });
  check('?demo=afterimage waits for the opening touch, then replays the demonstration', idle === 0 && playing.mode === 'replay' && playing.tick > 20 && playing.marks >= 6, JSON.stringify(playing));
  await done(demo);

  // Blind sessions: the experimental policy, whatever the settings say.
  const rows = [];
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const b = await open(`?condition=blind&seed=${seed}&visual=theatrical&renderer=afterimage&quality=low`, { width: 640, height: 480 });
    await begin(b.page);
    await b.page.evaluate(() => window.__handshake.stage.set('policy', 'theatrical'));
    const peaks = { intended: 0, abandoned: 0, alternatives: 0, expectations: 0, recalled: 0, lineage: 0, debris: 0 };
    let policy = '';
    for (let round = 0; round < 6; round++) {
      await b.page.evaluate(() => window.handshake.play([4, 7, 9, 7], { gap: 0.16 }));
      for (let step = 0; step < 8; step++) {
        const r = await b.page.evaluate(async () => { await window.handshake.advance(0.25); window.__handshake.redraw(); const x = window.handshake.visual(); return { policy: x.policy, tally: x.tally, census: x.census, keys: Object.keys(x).sort().join(',') }; });
        policy = r.policy;
        for (const k of Object.keys(peaks)) peaks[k] = Math.max(peaks[k], r.tally[k] ?? 0);
        peaks.intended = Math.max(peaks.intended, r.census.intended, r.census.abandoned, r.census.considered, r.census.anticipating, r.census.plans.length);
        rows.keys = r.keys;
      }
    }
    const kind = await b.page.evaluate(() => window.__handshake.controller.sim.config.counterpart.kind);
    const panel = await b.page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o' })); return document.getElementById('observatory').innerText; });
    rows.push({ kind, policy, withheld: Object.values(peaks).every((x) => x === 0), sealed: !/Radius is time|intended|given up/.test(panel) });
    await done(b);
  }
  const kinds = [...new Set(rows.map((r) => r.kind))];
  check('in blind sessions the picture reads actions only — no intention, alternative, expectation, recall or abandonment is ever drawn — whatever the counterpart and whatever the settings', rows.every((r) => r.policy === 'experimental' && r.withheld && r.sealed) && kinds.includes('adaptive') && kinds.length >= 3, `${rows.length} sessions: ${rows.map((r) => r.kind).join(', ')}`);
});

await browser.close();
await site.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} browser checks passed${failed ? `; diagnostics in ${artifacts}/` : ''}`);
process.exit(failed ? 1 : 0);
