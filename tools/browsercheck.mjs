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
const artifacts = flag('artifacts') ?? 'artifacts/browser';
const shots = flag('shots') ?? argv[1];
const site = await target(flag('url') ?? argv[0]);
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

async function open(query, viewport = { width: 1280, height: 800 }, extra = {}) {
  const context = await browser.newContext({ viewport, ...extra });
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

// 8. Hosting --------------------------------------------------------------------
check(`every request stayed inside ${new URL(base).pathname} and succeeded`, strays.length === 0 && site.misses.length === 0, [...new Set([...strays, ...site.misses.map((m) => 'server 404: ' + m)])].slice(0, 6).join(' | '));

await browser.close();
await site.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} browser checks passed${failed ? `; diagnostics in ${artifacts}/` : ''}`);
process.exit(failed ? 1 : 0);
