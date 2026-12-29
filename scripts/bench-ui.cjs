'use strict';
// Local browser benchmark. Bring Playwright via NODE_PATH; no browser code or fixtures ship.
// node scripts/bench-ui.cjs [mixed|matte|bonus|stress|crackle|sweep|tilt|collection|home] [desktop|wide|4k|phone|square|low] [repeats]
// COLD=1 relaunches for each mixed, bonus or single tilt run. Tilt accepts MATERIAL=all or a list like lava,starfield.
const { chromium, firefox, webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { createBenchServer } = require('./serve-bench.cjs');
const ubu = require('../shared/ubu.js');
const file = require('../shared/ubu-file.js');
const [suite = 'mixed', layout = 'desktop', repeats = 1] = process.argv.slice(2);
// A fresh page still shares the previous page's GPU process and shader cache.
const cold = process.env.COLD === '1';
const tilt = suite === 'tilt';
const finish = process.env.MATERIAL || (tilt ? 'denim' : 'crackle');
const all = tilt && finish === 'all';
const selection = finish.split(',');
const sweepTilt = all || (tilt && selection.length > 1);
if (cold && (sweepTilt || !['mixed', 'bonus', 'tilt'].includes(suite))) throw Error('COLD=1 expects mixed, bonus or single-material tilt');
if (selection.length > (tilt ? 5 : 1)) throw Error('Use up to five finishes for a tilt pack');
const textures = selection.map(key => all || key === 'matte' ? null : ubu.TEXTURES.indexOf(key));
if (textures.includes(-1) || (process.env.MATERIAL && !cold && !tilt)) throw Error('MATERIAL needs a known finish and COLD=1 or tilt');
const [texture] = textures;
const present = process.env.PRESENT === '1';
const layouts = {
  wide: [3840, 2029, 1], '4k': [3840, 2160, 1],
  desktop: [1920, 1080, 1], phone: [390, 844, 3], square: [900, 900, 1], low: [740, 280, 2]
};
if (!Object.hasOwn(layouts, layout) || !Number.isSafeInteger(+repeats) || +repeats < 1) throw Error('Expected desktop, wide, 4k, phone, square or low and a positive repeat count');
const [width, height, deviceScaleFactor] = layouts[layout];
const channel = process.env.BROWSER || 'chromium';
const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium;
if (engine !== chromium && (process.env.SLOW || process.env.PROFILE || present)) throw Error('CPU throttling, profiling and presentation tracing require Chromium');
const mint = 'A'.repeat(22), owner = 'benchmark';
const output = path.resolve(__dirname, '../bench-results');
const label = process.env.LABEL?.replace(/[^a-zA-Z0-9_-]/g, '_') || Date.now();
const name = [label, ...(cold ? ['cold', finish] : tilt ? [finish] : []), suite, layout].join('-');
const round = n => Math.round(n * 10) / 10;

async function fixtures(selectors) {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const key = 'bench', keys = { [key]: (await crypto.subtle.exportKey('jwk', pair.publicKey)).x };
  let state = 7359;
  const ubus = [];
  for (const selector of selectors) {
    if (sweepTilt) state = 7359; // Only the material varies across the selected cards.
    // Use repeatable, non-issued test DNA. Set the five gates explicitly.
    const dna = Buffer.from(Uint8Array.from({ length: 128 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state >>> 24;
    }));
    for (let i = 0; i < 5; i++) {
      const n = Array.isArray(selector) ? selector[i] : i === 0 ? selector : null;
      const value = n == null ? 0 : 992 + n;
      for (let j = 0; j < 10; j++) {
        const bit = 72 + 18 * i + j, mask = 128 >> (bit % 8);
        if (value & (512 >> j)) dna[bit >> 3] |= mask;
        else dna[bit >> 3] &= ~mask;
      }
    }
    if (tilt && (sweepTilt || !ubus.length)) dna[8] = 30 * 8 + 3; // Gunmetal, diagonal stripes at 135 degrees.
    const index = ubus.length + 1;
    const serial = String(index).padStart(12, '0'), id = Buffer.alloc(16, index).toString('base64url');
    const certificate = await file.sign({ mint, key, id, serial, issuedAt: 1792700000, dna: dna.toString('base64url') }, pair.privateKey);
    ubus.push({ serial, certificate, favorite: false });
  }
  return { config: { ready: true, login: true, mint, keys }, session: { owner, csrf: 'local' },
    starter: { seconds: 3600 }, ubus: { ubus, next: null }, teams: { teams: [] } };
}

function measure({ action, ms, present }) {
  const byId = id => document.getElementById(id);
  const deltas = [], mounts = [];
  const observer = new MutationObserver(() => mounts.push(performance.now() - start));
  const stage = byId('card-stage');
  if (stage) observer.observe(stage, { childList: true });
  let start, last, next = 0, scrolled = 0;
  const card = action === 'tilt' && stage?.querySelector('.trading-card');
  if (action === 'tilt' && !card) throw Error('Expected an open card for tilt');
  const rect = card && card.getBoundingClientRect();
  const pointer = (type, x, y) => card.dispatchEvent(new PointerEvent(type, {
    pointerType: 'mouse', clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y
  }));
  if (card) pointer('pointerenter', .5, .5);
  // A browser callback doesn't always update the tilt. Count actual pose changes separately.
  const tiltGaps = [];
  let transform = card && card.style.transform, lastChange;
  return new Promise(resolve => {
    function step() {
      const now = performance.now();
      if (last) deltas.push(now - last);
      else {
        start = now;
        if (present) performance.mark('bench-start');
      }
      last = now;
      const elapsed = now - start;
      if (card && card.style.transform !== transform) {
        transform = card.style.transform;
        tiltGaps.push(now - (lastChange ?? start));
        lastChange = now;
      }
      if (elapsed >= ms) {
        if (present) performance.mark('bench-end');
        if (card) pointer('pointerleave', 0, 0);
        observer.disconnect();
        resolve({ deltas, mounts, actions: next, scrolled, ...(card && { tiltGaps }), index: byId('reveal-progress')?.textContent,
          nodes: stage?.getElementsByTagName('*').length });
        return;
      }
      if (action === 'tilt') {
        const t = 2 * Math.PI * elapsed / ms;
        pointer('pointermove', .5 + .39 * Math.sin(3 * t), .5 + .36 * Math.sin(4 * t));
        next++;
      } else if (action === 'scroll') {
        const host = byId('collection-scroll');
        host.scrollTop = Math.round((host.scrollHeight - host.clientHeight) * (.5 - .5 * Math.cos(2 * Math.PI * elapsed / ms)));
        scrolled = Math.max(scrolled, host.scrollTop);
      } else if (action === 'rapid') {
        if (next < 8 && elapsed >= 330 * next) byId(next++ < 4 ? 'prev-ubu' : 'next-ubu').click();
      } else if (action === 'mint' && byId('mint-stage').dataset.show === 'open' && !byId('mint').hidden && next < 3) {
        // Two presses tear the Bonus Pack's strip after the initial Open.
        byId('mint').click();
        next++;
      } else if (action && !next) {
        byId(action).click();
        next++;
      }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
}

// Viz reports presentation for the whole browser surface, including compositor-only animation.
// Only one page is open. Clip to the exact measurement window, excluding CDP startup and teardown.
async function measurePresentation(cdp, page, action, ms) {
  const events = [];
  const collect = ({ value }) => events.push(...value);
  cdp.on('Tracing.dataCollected', collect);
  await cdp.send('Tracing.start', { categories: '-*,disabled-by-default-display.framedisplayed,blink.user_timing' });
  let result;
  try {
    result = await page.evaluate(measure, { action, ms, present: true });
  } finally {
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await complete;
    cdp.off('Tracing.dataCollected', collect);
  }
  const start = events.find(e => e.name === 'bench-start')?.ts;
  const end = events.find(e => e.name === 'bench-end')?.ts;
  const frames = events.filter(e => e.name === 'Display::FrameDisplayed' && e.ts >= start && e.ts <= end)
    .map(e => e.ts).sort((a, b) => a - b);
  if (frames.length < 2) throw Error('No presentation intervals in this sample. Check Chromium trace support and active content.');
  result.presentGaps = frames.slice(1).map((ts, i) => (ts - frames[i]) / 1000);
  return result;
}

async function run(browser, base, selectors, run) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor, hasTouch: deviceScaleFactor > 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const data = await fixtures(selectors);
  const certificates = data.ubus.ubus.map(u => u.certificate);
  if (suite === 'bonus') { data.starter.signup = true; data.ubus.ubus = []; }
  await page.route('**/api/**', route => {
    const endpoint = new URL(route.request().url()).pathname.slice(5);
    if (endpoint === 'starter' && route.request().method() === 'POST') {
      data.starter.signup = false;
      return route.fulfill({ json: { certificates } });
    }
    return route.fulfill({ json: data[endpoint] || {} });
  });
  const pack = !['collection', 'home'].includes(suite);
  if (pack && suite !== 'bonus') await page.addInitScript(({ key, certificates }) => {
    localStorage.setItem(key, JSON.stringify({ certificates, seen: 0 }));
  }, { key: 'ubumint:reveal:' + mint + ':' + owner, certificates });
  const cdp = engine === chromium ? await page.context().newCDPSession(page) : null;
  await cdp?.send('Performance.enable');
  const metrics = async () => cdp ? Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value])) : {};
  if (process.env.SLOW) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW });
  await page.goto(base + (pack ? '/mint' : suite === 'collection' ? '/collection' : '/?nobench=1'));
  try {
    if (pack) await page.waitForSelector('#mint-stage[data-show=' + (suite === 'bonus' ? 'bonus' : 'half') + '] #mint', { timeout: 8000 });
    if (suite === 'collection') await page.waitForSelector('#ubus .ubu-tile', { timeout: 8000 });
  } catch (error) {
    console.error(errors, await page.locator('body').innerText());
    throw error;
  }
  const samples = [];
  if (cold) await sample('settle', null, 1100);
  else await page.waitForTimeout(1100);
  const info = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return { gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), ready: performance.getEntriesByType('navigation')[0].loadEventEnd };
  });
  if (run === 1) console.log(browser.version(), info.gpu);
  async function sample(phase, action, ms, material, index) {
    const before = await metrics();
    const result = present ? await measurePresentation(cdp, page, action, ms) : await page.evaluate(measure, { action, ms });
    const after = await metrics();
    const gaps = [...result.deltas].sort((a, b) => a - b);
    const total = gaps.reduce((a, b) => a + b, 0);
    const row = { run, phase, material, fps: round(1000 * gaps.length / total),
      p95: round(gaps[Math.ceil(gaps.length * .95) - 1]), max: round(gaps.at(-1)),
      over25: gaps.filter(x => x > 25).length, over50: gaps.filter(x => x > 50).length,
      task: cdp ? round(1000 * (after.TaskDuration - before.TaskDuration)) : null,
      layout: cdp ? round(1000 * (after.LayoutDuration - before.LayoutDuration)) : null,
      mount: round(result.mounts[0] || 0), nodes: result.nodes };
    if ((cold || tilt) && (phase === 'first' || phase === 'unwrap')) {
      if (result.mounts.length !== 1) throw Error('Expected one card mount');
      let elapsed = 0;
      row.before = 0;
      row.reveal = 0;
      row.frames920 = 0;
      for (const gap of result.deltas) {
        elapsed += gap;
        // Charge the interval containing the mount to the reveal as well as those after it.
        const key = elapsed < result.mounts[0] ? 'before' : 'reveal';
        if (key === 'reveal' && row.firstFrame == null) row.firstFrame = round(elapsed);
        row[key] = Math.max(row[key], round(gap));
        if (key === 'reveal' && elapsed <= result.mounts[0] + 920) row.frames920++;
      }
    }
    if (action === 'tilt') {
      const changes = [...result.tiltGaps].sort((a, b) => a - b);
      if (changes.length < 2) throw Error('Card did not tilt');
      row.tiltFps = round(1000 * changes.length / total);
      row.tiltP95 = round(changes[Math.ceil(changes.length * .95) - 1]);
      row.tiltMax = round(changes.at(-1));
      row.tiltOver50 = changes.filter(gap => gap > 50).length;
    }
    if (present) {
      const shown = [...result.presentGaps].sort((a, b) => a - b);
      row.presentFps = round(1000 * shown.length / shown.reduce((a, b) => a + b, 0));
      row.presentP95 = round(shown[Math.ceil(shown.length * .95) - 1]);
      row.presentMax = round(shown.at(-1));
      row.presentOver50 = shown.filter(gap => gap > 50).length;
    }
    console.log(Object.values(row).join(' '));
    if (index != null && parseInt(result.index) !== index) throw Error('Expected card ' + index + ', got ' + result.index);
    if (action === 'rapid' && result.mounts.length !== 8) {
      console.warn('Rapid navigation mounted %d of 8 cards from %d clicks. Check interruptions before comparing FPS.', result.mounts.length, result.actions);
    }
    if (action === 'scroll' && !result.scrolled) throw Error('Collection did not scroll');
    samples.push({ ...row, ...result, heap: after.JSHeapUsedSize, dom: after.Nodes });
  }
  if (process.env.PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.start');
  }
  if (sweepTilt) {
    for (let i = 0; i < selectors.length; i++) {
      const material = ubu.TEXTURES[selectors[i]] || 'matte';
      await sample('first', i ? 'next-ubu' : 'mint', 2200, material, i + 1);
      await sample('still', null, 1000, material, i + 1);
      await sample('tilt', 'tilt', 4000, material, i + 1);
    }
  } else if (tilt) {
    await sample('first', 'mint', 2200, finish, 1);
    await sample('still', null, 1000, finish, 1);
    await sample('tilt', 'tilt', 4000, finish, 1);
  } else if (pack) {
    await sample('rest', null, 600);
    const finishes = selectors.map(s => [s].flat().map(n => ubu.TEXTURES[n] || 'matte').join('+'));
    for (let i = 0; i < selectors.length; i++) {
      const opening = !i && suite === 'bonus';
      await sample(opening ? 'unwrap' : 'first', i ? 'next-ubu' : 'mint', opening ? 5200 : suite === 'stress' ? 1900 : 1300, finishes[i], i + 1);
      if (cold && (opening || i === 1)) break;
    }
    if (!cold && suite !== 'sweep' && selectors.length === 5) {
      await sample('rapid', 'rapid', 3100, null, 5);
      for (let i = 3; i >= 0; i--) await sample('again', 'prev-ubu', 1150, finishes[i], i + 1);
    }
  } else if (suite === 'collection') {
    await sample('scroll', 'scroll', 3400);
    await sample('repeat', 'scroll', 3400);
  } else await sample('home', null, 5000);
  if (process.env.PROFILE) {
    const { profile } = await cdp.send('Profiler.stop');
    fs.writeFileSync(path.join(output, name + '-' + run + '.cpuprofile'), JSON.stringify(profile));
  }
  if (errors.length) throw Error(errors.join('\n'));
  await page.close();
  return { info, samples };
}

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const server = createBenchServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    const launch = () => engine.launch({ channel: engine === chromium ? channel : undefined, headless: true });
    browser = await launch();
    const sweep = Array.from({ length: Math.ceil(ubu.TEXTURES.length / 5) }, (_, i) =>
      ubu.TEXTURES.map((_, n) => n).slice(i * 5, i * 5 + 5));
    const groups = {
      tilt: all ? sweep : sweepTilt ? [textures] : [[texture, null, null, null, null]],
      mixed: [[null, texture, 31, 30, 27]], matte: [Array(5).fill(null)], crackle: [[null, 9, 9, 9, 9]],
      bonus: [[texture, null, 24]], stress: [[26, [9, 31], [null, 11, 14, 28, 30], [24, 6, 29], [15, 17]]],
      sweep,
      collection: [Array.from({ length: 150 }, (_, i) => i % 4 ? null : (i / 4) % 32)], home: [[]]
    }[suite];
    if (!Array.isArray(groups)) throw Error('Unknown UI benchmark suite: ' + suite);
    const results = { suite, width, height, deviceScaleFactor, channel, browser: browser.version(), throttle: +process.env.SLOW || 1, runs: [] };
    console.log('run phase material fps p95 max >25 >50 task layout mount nodes' + (tilt ? ' [first: before reveal frames920 firstFrame] [tilt: tiltFPS tiltP95 tiltMax tiltOver50]' : cold ? ' before reveal frames920 firstFrame' : '') + (present ? ' presentFPS presentP95 presentMax presentOver50' : ''));
    for (let i = 0; i < +repeats; i++) for (const group of groups) {
      if (cold && i) { await browser.close(); browser = await launch(); }
      results.runs.push(await run(browser, 'http://127.0.0.1:' + server.address().port, group, results.runs.length + 1));
      fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(results, null, 2) + '\n');
    }
  } finally { await browser?.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
