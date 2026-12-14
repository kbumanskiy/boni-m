// Смешанный кэш v32: новый app.js со старыми модулями из morse-v31 (fixtures/v31/).
//
//   node test/smoke-stats-mixed-v31.mjs          — старые metrics.js и audio.js: у них нет
//        activity*/isPlaying — запуск не падает, экраны переключаются, событие — как в v31
//        (m в сумме = min, без a/s/sl);
//   node test/smoke-stats-mixed-v31.mjs audio    — новый metrics.js, старый audio.js (без
//        isPlaying): пульса звука нет, но часы активности работают и событие — с a/s/sl.
import { registerHooks } from 'node:module';
import { boot, mkState } from './move-harness.mjs';
import { PINGS_URL } from '../app/js/support.js';

const onlyAudio = process.argv[2] === 'audio';
const fx = (f) => new URL(`../fixtures/v31/${f}`, import.meta.url).href;
const timing = new URL('../app/js/timing.js', import.meta.url).href;
const hits = { metrics: 0, audio: 0, timing: 0 };
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && ctx.parentURL.endsWith('/app/app.js')) {
      if (spec === './js/metrics.js' && !onlyAudio) { hits.metrics++; return { url: fx('metrics.js'), shortCircuit: true }; }
      if (spec === './js/audio.js') { hits.audio++; return { url: fx('audio.js'), shortCircuit: true }; }
    }
    // Снимок audio.js лежит не рядом с timing.js — ведём его импорт к настоящему.
    if (ctx.parentURL === fx('audio.js') && spec === './timing.js') { hits.timing++; return { url: timing, shortCircuit: true }; }
    return next(spec, ctx);
  },
});

const realNow = Date.now;
let shift = 0;
const MIN = 60000;
const st = await mkState('Тест', 30, {});
const name = onlyAudio ? 'smoke-stats-mixed-v31 audio' : 'smoke-stats-mixed-v31';
const T = await boot({
  url: 'https://example.com/', name,
  store: { boni_m_state: JSON.stringify(st) },
  beforeImport: () => { Date.now = () => realNow() + shift; },
});
const { window, document } = T;
const tag = onlyAudio ? 'старый audio.js' : 'v31 metrics.js + audio.js';
T.ok(hits.audio === 1 && hits.timing === 1 && hits.metrics === (onlyAudio ? 0 : 1), `смешанный кэш (${tag}): подставлены именно снимки v31`);
T.ok(T.$('#continue'), `смешанный кэш (${tag}): главная открылась`);
for (const t of ['learn', 'key', 'ref', 'cabinet', 'home']) { T.click(`[data-tab="${t}"]`); await T.sleep(20); shift += MIN; }
T.click('#puzzle'); await T.sleep(20); shift += MIN;
T.ok(T.$('#back'), `смешанный кэш (${tag}): экраны переключаются, Радиоигра открылась`);
// Звук в «Азбуке» и ключ — тоже не роняют (старый audio.js без isPlaying).
T.click('#back'); await T.sleep(20);
T.click('[data-tab="key"]'); await T.sleep(20);
const pad = T.$('#pad');
pad.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }));
pad.dispatchEvent(new window.Event('pointerup', { bubbles: true, cancelable: true }));
await T.sleep(20);
shift += 8 * MIN;                            // хвост 8 минут без касаний
T.sentOut.length = 0;
Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
document.dispatchEvent(new window.Event('visibilitychange'));
await T.sleep(30);
const ping = T.sentOut.find((r) => r.url === PINGS_URL);
T.ok(ping, `смешанный кэш (${tag}): при сворачивании событие ушло`);
const ev = JSON.parse(ping.body).events;
T.ok(ev.length === 1 && ev[0].min === 14, `смешанный кэш (${tag}): одно событие, min = 14 (пришло ${ev[0]?.min})`);
const e = ev[0];
const msum = Object.values(e.m || {}).reduce((x, y) => x + y, 0);
if (onlyAudio) {
  T.eq(Object.keys(e).sort(), ['a', 'day', 'k', 'ka', 'm', 'min', 'n', 's', 'sl', 'tr', 'v'], 'старый audio.js: событие v32 с a/s/sl');
  T.ok(e.a === 6 && msum === e.a && e.s === 1, `старый audio.js: хвост 8 минут не засчитан, a = 6 = сумма m (a ${e.a})`);
} else {
  T.eq(Object.keys(e).sort(), ['day', 'k', 'ka', 'm', 'min', 'n', 'tr', 'v'], 'v31 metrics.js: событие v31, без a/s/sl');
  T.ok(msum === e.min, `v31 metrics.js: сумма m = min (${msum})`);
}
Date.now = realNow;
T.finish();
