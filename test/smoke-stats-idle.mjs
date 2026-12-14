// Дымовой тест часов активности (v32, ТЗ-статистика-v31.md): простой не засчитывается.
//
//  1. Вкладка оставлена на главной на 2 часа: min ≈ 120, a = 0 (по ТЗ — не больше 5).
//  2. Длинная радиограмма на 50 групп, человек пишет на бумаге и экрана не касается:
//     пульс звука держит активность, a ≈ длительности приёма, один отрезок.
//  3. Радиограмму оборвали уходом с экрана, потом 2 часа тишины: оборванный звук
//     не держит «занят» — a = 0, утечки нет.
//  4. Телеграфный ключ: отпускание ключа — тоже сигнал (а не только касание экрана).
//  5. Свёрнутое приложение: время в фоне не засчитывается, после возврата — новые часы.
//
// Часы приложения сдвигаем вручную (Date.now + сдвиг). Звук — поддельный контекст
// в ручном режиме: передача «идёт», пока тест не передвинет её часы. Пульс (setInterval
// на M.PULSE_MS) перехватываем и зовём сами — ждать 30 настоящих секунд незачем.
// Запуск: node test/smoke-stats-idle.mjs
import { boot, mkState } from './move-harness.mjs';
import { makeFakeAudio } from './fake-audio.mjs';
import { PINGS_URL } from '../app/js/support.js';
import { PULSE_MS } from '../app/js/metrics.js';

const realNow = Date.now;
let shift = 0;
const MIN = 60000;
const fake = makeFakeAudio({ manual: true });
let pulse = null;
let pulsesMade = 0;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const PULSE_TOKEN = { unref() {} };

const st = await mkState('Тест', 30, {});
Object.assign(st.settings, { knowsAll: true, radiogramLong: true, radiogramGroups: 50, radiogramCpm: 40, radiogramKind: 'letters' });
const T = await boot({
  url: 'https://example.com/', name: 'smoke-stats-idle',
  store: { boni_m_state: JSON.stringify(st) },
  beforeImport: ({ window }) => {
    Date.now = () => realNow() + shift;
    window.AudioContext = fake.AudioContext;
    globalThis.setInterval = (fn, ms, ...rest) => {
      if (ms === PULSE_MS) { pulse = fn; pulsesMade++; return PULSE_TOKEN; }
      return realSetInterval(fn, ms, ...rest);
    };
    globalThis.clearInterval = (id) => { if (id === PULSE_TOKEN) { pulse = null; return; } realClearInterval(id); };
  },
});
const { window, document } = T;
const pings = () => T.sentOut.filter((r) => r.url === PINGS_URL);
const lastEvent = () => { const p = pings(); return JSON.parse(p[p.length - 1].body).events.at(-1); };
const hide = async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new window.Event('visibilitychange'));
  await T.sleep(30);
};
const show = async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  await T.sleep(20);
};
const wait = (ms) => { shift += ms; };
const dbg = () => window.__rgDebug;
// На главную: с экрана приёма — «Прервать», с подготовки — «Назад».
const goHome = async () => {
  for (let i = 0; i < 4 && !T.$('#continue'); i++) {
    const b = T.$('#abort') || T.$('#back');
    if (!b) break;
    b.click(); await T.sleep(20);
  }
};

T.ok(T.$('#continue'), 'главная открылась');
T.ok(typeof pulse === 'function' && pulsesMade === 1, 'пульс звука заведён вместе с занятием');

// ——— 1. Забытая на главной вкладка ———
T.sentOut.length = 0;
wait(120 * MIN);
for (let i = 0; i < 10; i++) pulse(); // таймер тикал, но звука не было — пульс ничего не засчитал
await hide();
T.ok(pulse === null, 'при сворачивании пульс остановлен');
let e = lastEvent();
T.ok(e.min === 120, `забытая вкладка: min = 120 (как раньше, время открытым), пришло ${e.min}`);
T.ok(e.a === 0 && e.a <= 5, `забытая вкладка: a = 0 (ТЗ: не больше 5), пришло ${e.a}`);
T.ok(e.s === 0 && JSON.stringify(e.sl) === '[0,0,0,0,0,0]' && !('m' in e), 'забытая вкладка: отрезков нет, m не пишется');
T.eq(Object.keys(e).sort(), ['a', 'day', 'k', 'ka', 'min', 'n', 's', 'sl', 'tr', 'v'], 'забытая вкладка: в событии ровно эти поля');

// ——— 2. Длинная радиограмма без касаний ———
await show();
T.ok(typeof pulse === 'function' && pulsesMade === 2, 'после возврата пульс заведён заново');
T.sentOut.length = 0;
T.click('#radiogram'); await T.sleep(20);
T.ok(T.$('[data-dur="long"]')?.classList.contains('active'), 'радиограмма: выбрана «Длинная» (50 групп)');
T.click('#start'); await T.sleep(20);
T.ok(dbg().phase === 'receive' && !dbg().ended, 'радиограмма: приём начат, передача идёт');
let steps = 0;
while (!dbg().ended && steps < 200) {
  wait(PULSE_MS);
  pulse();                                   // так тикает таймер раз в 30 секунд
  fake.last.currentTime += PULSE_MS / 1000;  // передача продвинулась на те же 30 секунд
  await T.sleep(5);                          // кадры анимации доигрывают
  steps++;
}
T.ok(dbg().ended, `радиограмма: передача дозвучала за ${steps} шагов по 30 с`);
const durMin = (steps * PULSE_MS) / MIN;
T.ok(durMin > 6, `радиограмма длиннее порога простоя (${durMin} мин > 5): без пульса она стала бы простоем`);
await hide();
e = lastEvent();
T.ok(Math.abs(e.a - durMin) <= 1, `радиограмма: a = ${e.a} ≈ длительности приёма ${durMin} мин`);
T.ok(e.a <= e.min, `радиограмма: a ≤ min (${e.a} ≤ ${e.min})`);
T.ok(e.s === 1 && e.sl.reduce((x, y) => x + y, 0) === 1, 'радиограмма: один отрезок занятия');
T.ok(e.m && e.m.r >= e.a - 1 && Object.values(e.m).reduce((x, y) => x + y, 0) === e.a,
  `радиограмма: минуты ушли разделу «Радиограмма», сумма m = a (${JSON.stringify(e.m)})`);

// ——— 3. Оборванный звук не держит «занят» ———
await show();
T.sentOut.length = 0;
await goHome();
T.click('#radiogram'); await T.sleep(20);
T.click('#start'); await T.sleep(20);
T.ok(dbg().phase === 'receive' && !dbg().ended, 'обрыв: приём начат');
await goHome();                              // ушли с экрана — stopAll, onDone не придёт
T.ok(T.$('#continue'), 'обрыв: вернулись на главную');
for (let i = 0; i < 240; i++) { wait(PULSE_MS); pulse(); } // 2 часа тишины, таймер тикает
await hide();
e = lastEvent();
T.ok(e.min === 120 && e.a === 0, `обрыв: 2 часа после оборванной передачи не засчитаны (min ${e.min}, a ${e.a})`);

// ——— 4. Телеграфный ключ ———
await show();
T.sentOut.length = 0;
T.click('[data-tab="key"]'); await T.sleep(20);
const pad = T.$('#pad');
T.ok(pad, 'ключ: площадка на месте');
const press = () => pad.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }));
const release = () => pad.dispatchEvent(new window.Event('pointerup', { bubbles: true, cancelable: true }));
// Нажали, держали 4 минуты, отпустили — и так дважды. Сами касания экрана разделены
// 8 минутами: засчитать их помогает только отпускание ключа (keyUp).
press(); wait(4 * MIN); release(); await T.sleep(5);
wait(4 * MIN); press(); wait(4 * MIN); release(); await T.sleep(5);
wait(6 * MIN);                               // хвост 6 минут — простой
await hide();
e = lastEvent();
T.ok(e.min === 18 && e.a === 12, `ключ: нажатие и отпускание — сигналы, хвост не засчитан (min ${e.min}, a ${e.a})`);
T.ok(e.s === 1 && e.sl[2] === 1 && e.m.k === 12, 'ключ: один отрезок 5–14 мин, все минуты — «Ключу»');

// ——— 5. Свёрнутое приложение ———
await show();
T.sentOut.length = 0;
wait(2 * MIN); T.fire(document.body, 'pointerdown');
wait(1 * MIN);
await hide();
const before = lastEvent();
wait(90 * MIN);                              // в фоне полтора часа
await show();
T.sentOut.length = 0;
wait(3 * MIN); T.fire(document.body, 'touchstart');
await hide();
const after = lastEvent();
T.ok(before.a === 3 && before.min === 3, `до сворачивания: 3 минуты (a ${before.a})`);
T.ok(after.a === 3 && after.min === 3, `после возврата: время в фоне не засчитано, новое занятие — 3 минуты (a ${after.a}, min ${after.min})`);

const body = pings().map((p) => p.body).join('');
T.ok(!body.includes('Тест') && !/T\d\d:/.test(body), 'наружу ни имени, ни времени суток');

Date.now = realNow;
globalThis.setInterval = realSetInterval;
globalThis.clearInterval = realClearInterval;
T.finish();
