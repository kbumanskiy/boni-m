// Смешанный кэш для статистики: новый app.js со старым metrics.js (v29, fixtures/v29/).
// У старого модуля нет modeClock/switchMode — запуск не падает, экраны переключаются,
// событие уходит прежними четырьмя полями.
// Запуск: node test/smoke-stats-mixed.mjs
import { registerHooks } from 'node:module';
import { boot, mkState } from './move-harness.mjs';
import { PINGS_URL } from '../app/js/support.js';

const oldMetrics = new URL('../fixtures/v29/metrics.js', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && ctx.parentURL.endsWith('/app/app.js') && spec === './js/metrics.js') {
      return { url: oldMetrics, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

const realNow = Date.now;
let shift = 0;
const st = await mkState('Тест', 30, {});
const T = await boot({
  url: 'https://example.com/', name: 'smoke-stats-mixed',
  store: { boni_m_state: JSON.stringify(st) },
  beforeImport: () => { Date.now = () => realNow() + shift; },
});
const { window, document } = T;
T.ok(T.$('#continue'), 'смешанный кэш: главная открылась');
for (const t of ['learn', 'key', 'ref', 'cabinet', 'home']) { T.click(`[data-tab="${t}"]`); await T.sleep(20); shift += 60000; }
T.click('#puzzle'); await T.sleep(20); shift += 60000;
T.ok(T.$('#back'), 'смешанный кэш: экраны переключаются, Радиоигра открылась');
T.sentOut.length = 0;
Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
document.dispatchEvent(new window.Event('visibilitychange'));
await T.sleep(30);
const ping = T.sentOut.find((r) => r.url === PINGS_URL);
T.ok(ping, 'смешанный кэш: при сворачивании событие ушло');
const ev = JSON.parse(ping.body).events;
T.ok(ev.length === 1 && Object.keys(ev[0]).sort().join() === 'day,k,min,v' && ev[0].min === 6,
  'смешанный кэш: прежние четыре поля, min = 6');
Date.now = realNow;
T.finish();
