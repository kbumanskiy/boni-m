// Статистика: что уходит, когда и что НЕ уходит.
// Наружу — номер установки, версия, минуты, дата; с v30 ещё минуты по разделам (m),
// освоено букв (n), курс (tr) и «Я уже знаю азбуку» (ka). Больше ничего.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  METRICS_KEY, QUEUE_MAX, MIN_MAX, MODES, PAYLOAD_MAX,
  newHex, emptyMeta, loadMeta, saveMeta, ensureId,
  sessionEvent, enqueue, buildPayload, dropSent, metricsOn,
  modeClock, switchMode, splitMinutes,
} from '../app/js/metrics.js';
import * as M from '../app/js/metrics.js';
import * as OLD from '../fixtures/v29/metrics.js';
import * as V31 from '../fixtures/v31/metrics.js';

import { readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/js/version.js';

test('версия приложения совпадает с именем кэша в sw.js — поднимать вместе', () => {
  const sw = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
  const m = sw.match(/const CACHE = '([^']+)'/);
  assert.equal(APP_VERSION, m && m[1]);
});

const fakeStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

test('номер установки — 16 шестнадцатеричных знаков из случайных байт', () => {
  const id = newHex(8, () => new Uint8Array([0, 1, 254, 255, 16, 32, 64, 128]));
  assert.equal(id, '0001feff10204080');
  assert.match(newHex(8), /^[0-9a-f]{16}$/);
});

test('номер установки создаётся один раз и потом не меняется', () => {
  const meta = ensureId(emptyMeta());
  assert.match(meta.id, /^[0-9a-f]{16}$/);
  const again = ensureId(meta);
  assert.equal(again.id, meta.id);
});

test('meta читается и пишется в отдельный ключ, битые данные → пустая meta', () => {
  const st = fakeStorage();
  assert.deepEqual(loadMeta(st), emptyMeta());
  st.setItem(METRICS_KEY, '{нет');
  assert.deepEqual(loadMeta(st), emptyMeta());
  const meta = ensureId(emptyMeta());
  assert.equal(saveMeta(meta, st), true);
  assert.deepEqual(loadMeta(st), meta);
  assert.notEqual(METRICS_KEY, 'boni_m_state', 'статистика не лезет в состояние прогресса');
});

test('событие занятия: минуты округляются, версия и день — как есть', () => {
  const ev = sessionEvent({ start: 1000, end: 1000 + 7.4 * 60000, version: 'morse-v22', day: '2026-09-14' });
  assert.equal(ev.min, 7);
  assert.equal(ev.v, 'morse-v22');
  assert.equal(ev.day, '2026-09-14');
  assert.match(ev.k, /^[0-9a-f]{8}$/, 'у события есть ключ для склейки повторов');
});

test('событие занятия: кривое время не даёт отрицательных или бесконечных минут', () => {
  assert.equal(sessionEvent({ start: 5000, end: 1000, version: 'x', day: 'd' }).min, 0);
  assert.equal(sessionEvent({ start: 0, end: 1e12, version: 'x', day: 'd' }).min, MIN_MAX);
  assert.equal(sessionEvent({ start: NaN, end: 1000, version: 'x', day: 'd' }).min, 0);
});

test('очередь не растёт бесконечно: старые события выпадают', () => {
  let meta = emptyMeta();
  for (let i = 0; i < QUEUE_MAX + 5; i++) {
    meta = enqueue(meta, sessionEvent({ start: 0, end: i * 60000, version: 'v', day: 'd' }));
  }
  assert.equal(meta.queue.length, QUEUE_MAX);
  assert.equal(meta.queue[0].min, 5, 'выпали самые старые');
});

test('в отправке нет ничего, кроме номера, источника и событий', () => {
  let meta = ensureId(emptyMeta());
  meta = enqueue(meta, sessionEvent({ start: 0, end: 120000, version: 'v', day: '2026-09-14' }));
  meta = enqueue(meta, sessionEvent({ start: 0, end: 120000, version: 'v', day: '2026-09-14',
    modes: { l: 90000, o: 30000 }, extra: { n: 12, tr: 'ru', ka: false } }));
  const p = buildPayload(meta);
  assert.deepEqual(Object.keys(p).sort(), ['events', 'from', 'id']);
  assert.equal(p.from, 'app');
  assert.deepEqual(Object.keys(p.events[0]).sort(), ['day', 'k', 'min', 'v'], 'без разделов — прежние четыре поля');
  assert.deepEqual(Object.keys(p.events[1]).sort(), ['day', 'k', 'ka', 'm', 'min', 'n', 'tr', 'v']);
  assert.equal(JSON.stringify(p).includes('name'), false);
});

// ——— Минуты по разделам (29.11.2026) ———

test('разделы: шесть ключей, как в интерфейсе', () => {
  assert.deepEqual(MODES, ['l', 'k', 'r', 'g', 'a', 'o']);
});

test('часы разделов: смена экрана отдаёт прошедшее время прежнему разделу', () => {
  let c = modeClock('o', 0);
  c = switchMode(c, 'l', 60000);      // минута на главной
  c = switchMode(c, 'k', 60000 * 6);  // пять минут «Учиться»
  c = switchMode(c, 'l', 60000 * 8);  // две минуты «Ключ», снова «Учиться»
  c = switchMode(c, 'l', 60000 * 9);  // тот же раздел — просто копится
  assert.deepEqual(c.ms, { o: 60000, l: 360000, k: 120000 });
  assert.equal(c.mode, 'l');
  assert.equal(modeClock('чужое', 0).mode, 'o', 'неизвестный раздел — «остальное»');
  assert.deepEqual(switchMode(modeClock('l', 100), 'k', 50).ms, {}, 'часы назад — время не прибавляется');
});

test('минуты по разделам в сумме равны min — всегда (случайные разбиения)', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 2000; i++) {
    let c = modeClock(MODES[Math.floor(rnd() * 6)], 0);
    let now = 0;
    const steps = 1 + Math.floor(rnd() * 12);
    for (let j = 0; j < steps; j++) { now += Math.floor(rnd() * 15 * 60000); c = switchMode(c, MODES[Math.floor(rnd() * 6)], now); }
    const ev = sessionEvent({ start: 0, end: now, version: 'v', day: 'd', modes: c.ms });
    const sum = Object.values(ev.m).reduce((s, x) => s + x, 0);
    assert.equal(sum, ev.min, `разбиение ${JSON.stringify(c.ms)}`);
    assert.ok(Object.values(ev.m).every((x) => Number.isInteger(x) && x > 0), 'только целые и без нулей');
  }
});

test('минуты по разделам: три раздела по 0,4 минуты при min = 1 дают 1, а не 0', () => {
  const ev = sessionEvent({ start: 0, end: 72000, version: 'v', day: 'd', modes: { l: 24000, k: 24000, o: 24000 } });
  assert.equal(ev.min, 1);
  assert.deepEqual(ev.m, { l: 1 }, 'при равных остатках — первый по порядку раздел');
});

test('минуты по разделам: min = 0 — пустой объект; один раздел — всё ему; потолок 600 тоже делится', () => {
  assert.deepEqual(sessionEvent({ start: 0, end: 20000, version: 'v', day: 'd', modes: { l: 20000 } }).m, {});
  assert.deepEqual(sessionEvent({ start: 0, end: 7 * 60000, version: 'v', day: 'd', modes: { r: 7 * 60000 } }).m, { r: 7 });
  const big = sessionEvent({ start: 0, end: 900 * 60000, version: 'v', day: 'd', modes: { l: 600 * 60000, o: 300 * 60000 } });
  assert.equal(big.min, MIN_MAX);
  assert.deepEqual(big.m, { l: 400, o: 200 });
  assert.deepEqual(splitMinutes({}, 5), {}, 'нет времени по разделам — нечего делить');
  assert.deepEqual(splitMinutes({ l: NaN, k: -5, x: 9 }, 3), {}, 'мусор и чужие ключи не попадают');
});

test('доп. поля: n — целое 0…99, tr — только ru/en, ka — 0/1; лишнее не уходит', () => {
  const ev = sessionEvent({ start: 0, end: 60000, version: 'v', day: 'd', modes: {},
    extra: { n: 14.2, tr: 'ru', ka: true, name: 'Бонислав', callsign: 'RA1AAA' } });
  assert.equal(ev.n, 14); assert.equal(ev.tr, 'ru'); assert.equal(ev.ka, 1);
  assert.equal(JSON.stringify(ev).includes('Бонислав') || JSON.stringify(ev).includes('RA1AAA'), false);
  const bad = sessionEvent({ start: 0, end: 60000, version: 'v', day: 'd', extra: { n: -1, tr: 'de', ka: 0 } });
  assert.equal('n' in bad, false); assert.equal('tr' in bad, false); assert.equal(bad.ka, 0);
  assert.equal(sessionEvent({ start: 0, end: 60000, version: 'v', day: 'd', extra: { n: 500 } }).n, 99);
});

test('пакет всегда меньше 8 КБ приёмника: полная очередь самых длинных событий', () => {
  let meta = ensureId(emptyMeta());
  const modes = Object.fromEntries(MODES.map((k) => [k, 100 * 60000]));
  for (let i = 0; i < QUEUE_MAX; i++) {
    meta = enqueue(meta, sessionEvent({ start: 0, end: 600 * 60000, version: 'morse-v30.123456789x', day: '2026-11-29',
      modes, extra: { n: 32, tr: 'en', ka: true } }));
  }
  const body = JSON.stringify(buildPayload(meta));
  assert.ok(Buffer.byteLength(body) <= PAYLOAD_MAX, `тело ${Buffer.byteLength(body)} байт`);
  assert.ok(PAYLOAD_MAX < 8 * 1024);
  // Откат на v29 шлёт очередь целиком, без нарезки: и тогда меньше 8 КБ.
  const whole = JSON.stringify({ id: meta.id, from: 'app', events: meta.queue });
  assert.ok(Buffer.byteLength(whole) < 8 * 1024, `вся очередь ${Buffer.byteLength(whole)} байт`);
});

test('обычная полная очередь (версия morse-v30) уходит одним пакетом', () => {
  let meta = ensureId(emptyMeta());
  const modes = Object.fromEntries(MODES.map((k) => [k, 100 * 60000]));
  for (let i = 0; i < QUEUE_MAX; i++) {
    meta = enqueue(meta, sessionEvent({ start: 0, end: 600 * 60000, version: 'morse-v30', day: '2026-11-29',
      modes, extra: { n: 32, tr: 'en', ka: true } }));
  }
  assert.equal(buildPayload(meta).events.length, QUEUE_MAX);
});

test('пакет режется по размеру: что не влезло — уходит следующим разом', () => {
  let meta = ensureId(emptyMeta());
  for (let i = 0; i < 30; i++) meta = enqueue(meta, { k: newHex(4), v: 'v', min: 1, day: 'd', junk: 'x'.repeat(400) });
  const p1 = buildPayload(meta);
  assert.ok(Buffer.byteLength(JSON.stringify(p1)) <= PAYLOAD_MAX);
  assert.ok(p1.events.length > 0 && p1.events.length < 30);
  meta = dropSent(meta, p1.events.map((e) => e.k));
  assert.equal(meta.queue.length, 30 - p1.events.length, 'неушедшие остались в очереди');
});

// ——— Совместимость с v29 (старая очередь, смешанный кэш) ———

test('снимок metrics.js v29 настоящий (98d285b), не правился', () => {
  const raw = readFileSync(new URL('../fixtures/v29/metrics.js', import.meta.url), 'utf8');
  const body = raw.slice(raw.indexOf('\n') + 1);
  assert.equal(createHash('sha256').update(body).digest('hex'), '0625663f5398f7c994d7298d194ef27fac834a0b92b1823e3dd2890ca465b42f');
});

test('старая очередь (события v29) читается и уходит как была, без новых полей', () => {
  const st = fakeStorage();
  let old = OLD.ensureId(OLD.emptyMeta());
  old = OLD.enqueue(old, OLD.sessionEvent({ start: 0, end: 5 * 60000, version: 'morse-v29', day: '2026-11-28' }));
  old = OLD.enqueue(old, OLD.sessionEvent({ start: 0, end: 2 * 60000, version: 'morse-v29', day: '2026-11-28' }));
  OLD.saveMeta(old, st);
  const meta = loadMeta(st);
  assert.deepEqual(meta, old, 'новый модуль читает очередь v29 без потерь');
  const p = buildPayload(meta);
  assert.deepEqual(p, { id: old.id, from: 'app', events: old.queue });
});

test('смешанный кэш, старый app.js + новый metrics.js: вызов как в v29 даёт прежние четыре поля', () => {
  const ev = sessionEvent({ start: 0, end: 3 * 60000, version: 'morse-v29', day: '2026-11-29' });
  assert.deepEqual(Object.keys(ev).sort(), ['day', 'k', 'min', 'v']);
});

test('смешанный кэш, новый app.js + старый metrics.js: лишние аргументы не мешают, новых функций нет', () => {
  const ev = OLD.sessionEvent({ start: 0, end: 3 * 60000, version: 'morse-v30', day: '2026-11-29', modes: { l: 1 }, extra: { n: 3 } });
  assert.deepEqual(Object.keys(ev).sort(), ['day', 'k', 'min', 'v']);
  assert.equal(typeof OLD.modeClock, 'undefined', 'app.js обязан звать modeClock/switchMode с проверкой');
  assert.equal(typeof OLD.switchMode, 'undefined');
});

test('откат на v29: старый модуль читает и шлёт очередь с новыми событиями', () => {
  const st = fakeStorage();
  let meta = ensureId(emptyMeta());
  meta = enqueue(meta, sessionEvent({ start: 0, end: 4 * 60000, version: 'morse-v30', day: 'd', modes: { l: 4 * 60000 }, extra: { n: 5, tr: 'ru', ka: false } }));
  saveMeta(meta, st);
  const back = OLD.loadMeta(st);
  assert.deepEqual(back, meta);
  assert.equal(OLD.buildPayload(back).events[0].m.l, 4);
});

test('пустая очередь — отправлять нечего', () => {
  assert.equal(buildPayload(ensureId(emptyMeta())), null);
});

test('после успешной отправки ушедшие события снимаются, новые остаются', () => {
  let meta = ensureId(emptyMeta());
  meta = enqueue(meta, sessionEvent({ start: 0, end: 60000, version: 'v', day: 'd' }));
  meta = enqueue(meta, sessionEvent({ start: 0, end: 60000, version: 'v', day: 'd' }));
  const sentKeys = meta.queue.map((e) => e.k);
  meta = enqueue(meta, sessionEvent({ start: 0, end: 180000, version: 'v', day: 'd' })); // пришло, пока слали
  meta = dropSent(meta, sentKeys);
  assert.equal(meta.queue.length, 1);
  assert.equal(meta.queue[0].min, 3);
});

test('выключатель: по умолчанию включено, false выключает', () => {
  assert.equal(metricsOn({}), true);
  assert.equal(metricsOn({ metrics: true }), true);
  assert.equal(metricsOn({ metrics: false }), false);
});

// ——— v32: часы активности (ТЗ-статистика-v31.md, делается в v32) ———
const MIN = 60000;
const SEC = 1000;
// Лента сигналов: открытие в 0, касания в моменты touches, сворачивание в end.
function run(touches, end, { mode = 'o', switches = [] } = {}) {
  let c = M.activityClock(mode, 0);
  const evs = [...touches.map((t) => ({ t, touch: true })), ...switches.map(([t, m]) => ({ t, m }))]
    .sort((x, y) => x.t - y.t);
  for (const e of evs) c = e.touch ? M.activityTouch(c, e.t) : M.activityMode(c, e.m, e.t);
  return M.activityStop(c, end);
}
const evOf = (act, end, extra) => M.sessionEvent({ start: 0, end, version: 'morse-v32', day: '2026-12-14', activity: act, extra });

test('v32: порог простоя — 5 минут, пульс звука — 30 секунд, рядом с MIN_MAX', () => {
  assert.equal(M.IDLE_MS, 5 * MIN);
  assert.equal(M.PULSE_MS, 30 * SEC);
  assert.ok(M.PULSE_MS < M.IDLE_MS);
});

test('v32: 4 минуты без касаний засчитаны, 6 минут — нет, хвост 7 минут — нет', () => {
  // открыли (0), касание в 4 мин — засчитано 4; следующее в 10 мин (6 мин тишины) — нет;
  // касание в 12 — ещё 2; сворачивание в 19 (хвост 7) — нет.
  const act = run([4 * MIN, 10 * MIN, 12 * MIN], 19 * MIN);
  assert.equal(act.act, 6 * MIN);
  assert.equal(act.s, 2, 'простой 6 минут разрезал занятие на два отрезка');
  const ev = evOf(act, 19 * MIN);
  assert.equal(ev.min, 19);
  assert.equal(ev.a, 6);
  assert.equal(ev.s, 2);
  assert.deepEqual(ev.sl, [0, 2, 0, 0, 0, 0], 'оба отрезка — 1–4 мин (4 и 2)');
});

test('v32: ровно 5 минут — ещё занятие, 5 минут и 1 мс — уже простой', () => {
  assert.equal(run([5 * MIN], 5 * MIN).act, 5 * MIN);
  assert.equal(run([5 * MIN + 1], 5 * MIN + 1).act, 0);
  assert.equal(run([], 5 * MIN).act, 5 * MIN, 'хвост ровно 5 минут засчитан');
});

test('v32: пульс звука каждые 30 с держит активность 20 минут без касаний', () => {
  const pulses = Array.from({ length: 40 }, (_, i) => (i + 1) * 30 * SEC); // 0:30 … 20:00
  const act = run(pulses, 20 * MIN);
  assert.equal(act.act, 20 * MIN);
  const ev = evOf(act, 20 * MIN);
  assert.equal(ev.a, 20);
  assert.equal(ev.s, 1);
  assert.deepEqual(ev.sl, [0, 0, 0, 1, 0, 0], 'один отрезок 20 мин — корзина 15–29');
  // Без пульса те же 20 минут — простой: засчитано 0.
  assert.equal(evOf(run([], 20 * MIN), 20 * MIN).a, 0);
});

test('v32: забытая на главной вкладка на 2 часа — a = 0, min = 120, m не пишется', () => {
  const ev = evOf(run([], 120 * MIN), 120 * MIN);
  assert.equal(ev.min, 120);
  assert.equal(ev.a, 0);
  assert.equal(ev.s, 0);
  assert.deepEqual(ev.sl, [0, 0, 0, 0, 0, 0]);
  assert.ok(!('m' in ev), 'при a = 0 поля m нет');
});

test('v32: корзины длины отрезка — по миллисекундам: <1, 1–4, 5–14, 15–29, 30–59, 60+', () => {
  const one = (ms) => {
    const pulses = [];
    for (let t = 30 * SEC; t < ms; t += 30 * SEC) pulses.push(t);
    pulses.push(ms);
    return run(pulses, ms).sl;
  };
  assert.deepEqual(one(59 * SEC), [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(one(1 * MIN), [0, 1, 0, 0, 0, 0]);
  assert.deepEqual(one(4 * MIN + 50 * SEC), [0, 1, 0, 0, 0, 0], '4 мин 50 с — ещё 1–4');
  assert.deepEqual(one(5 * MIN), [0, 0, 1, 0, 0, 0]);
  assert.deepEqual(one(14 * MIN + 59 * SEC), [0, 0, 1, 0, 0, 0]);
  assert.deepEqual(one(15 * MIN), [0, 0, 0, 1, 0, 0]);
  assert.deepEqual(one(30 * MIN), [0, 0, 0, 0, 1, 0]);
  assert.deepEqual(one(59 * MIN), [0, 0, 0, 0, 1, 0]);
  assert.deepEqual(one(60 * MIN), [0, 0, 0, 0, 0, 1]);
  assert.deepEqual(one(300 * MIN), [0, 0, 0, 0, 0, 1]);
});

test('v32: отрезок нулевой длины (открыли и бросили, одно касание) не считается', () => {
  const ev = evOf(run([0], 60 * MIN), 60 * MIN);
  assert.equal(ev.s, 0);
  // А 10 секунд — уже отрезок «<1».
  const ev2 = evOf(run([10 * SEC], 60 * MIN), 60 * MIN);
  assert.deepEqual([ev2.a, ev2.s, ev2.sl], [0, 1, [1, 0, 0, 0, 0, 0]]);
});

test('v32: случайные ленты — a ≤ min, sum(sl) = s, sum(m) = a, s ≤ 99', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 400; i++) {
    const n = Math.floor(rnd() * 60);
    let t = 0;
    const touches = [];
    const switches = [];
    for (let j = 0; j < n; j++) {
      t += Math.floor(rnd() * (rnd() < 0.2 ? 20 * MIN : 3 * MIN));
      if (rnd() < 0.3) switches.push([t, M.MODES[Math.floor(rnd() * 6)]]); else touches.push(t);
    }
    const end = t + Math.floor(rnd() * 10 * MIN);
    const act = run(touches, end, { switches });
    const ev = evOf(act, end);
    assert.ok(Number.isInteger(ev.a) && ev.a >= 0 && ev.a <= ev.min, `a ${ev.a} ≤ min ${ev.min}`);
    assert.equal(ev.sl.length, 6);
    assert.equal(ev.sl.reduce((x, y) => x + y, 0), ev.s);
    assert.ok(ev.s >= 0 && ev.s <= 99);
    if (ev.a > 0) assert.equal(Object.values(ev.m).reduce((x, y) => x + y, 0), ev.a);
    else assert.ok(!('m' in ev));
    const msSum = Object.values(act.ms).reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(msSum - act.act) < 1e-6, 'время по разделам = засчитанному');
  }
});

test('v32: раздел, в котором был простой, минут не получает', () => {
  // 0–3 мин «Учиться» (касание в 3), переход на главную в 3, там 40 мин тишины,
  // касание в 43 и «Ключ» до 50 (касания каждые 2 мин).
  const act = run([3 * MIN, 43 * MIN, 45 * MIN, 47 * MIN, 49 * MIN], 50 * MIN,
    { mode: 'l', switches: [[3 * MIN, 'o'], [43 * MIN, 'k']] });
  const ev = evOf(act, 50 * MIN);
  assert.equal(ev.min, 50);
  assert.equal(ev.a, 10);
  assert.deepEqual(ev.m, { l: 3, k: 7 }, 'главная, где простаивали 40 минут, не получила ничего');
  assert.equal(ev.s, 2);
});

test('v32: смена раздела без касания делит засчитанный промежуток по разделам', () => {
  // касания в 0 и 4 мин, в 1 мин экран сменился сам (без касания)
  const act = run([4 * MIN], 4 * MIN, { mode: 'l', switches: [[1 * MIN, 'r']] });
  assert.deepEqual(evOf(act, 4 * MIN).m, { l: 1, r: 3 });
});

test('v32: часы телефона перевели назад — промежуток не засчитан, дальше счёт идёт', () => {
  let c = M.activityClock('o', 0);
  for (const t of [2 * MIN, 1 * MIN, 3 * MIN]) c = M.activityTouch(c, t);
  const act = M.activityStop(c, 3 * MIN);
  // 0→2: +2; 2→1: назад — не засчитано, отрезок закрыт; 1→3: +2; хвост 0.
  assert.equal(act.act, 4 * MIN);
  assert.equal(act.s, 2);
});

test('v32: переход через полночь — счёт по меткам времени, день события — день сворачивания', () => {
  // 23:50 → 00:10, касания каждые 2 минуты: 20 минут занятия в одном событии на новый день.
  const start = new Date(2026, 11, 14, 23, 50).getTime();
  let c = M.activityClock('l', start);
  for (let t = start + 2 * MIN; t <= start + 20 * MIN; t += 2 * MIN) c = M.activityTouch(c, t);
  const end = start + 20 * MIN;
  const act = M.activityStop(c, end);
  const ev = M.sessionEvent({ start, end, version: 'morse-v32', day: M.localDay(new Date(end)), activity: act });
  assert.equal(ev.day, '2026-12-15');
  assert.deepEqual([ev.min, ev.a, ev.s, ev.m], [20, 20, 1, { l: 20 }]);
});

test('v32: скрытие приложения — фон не засчитан, после возврата новые часы', () => {
  // Занятие 1: 0–3 мин с касаниями, свернули в 3. В фоне 30 мин. Занятие 2: 33–35.
  let c = M.activityClock('l', 0);
  c = M.activityTouch(c, 3 * MIN);
  const e1 = evOf(M.activityStop(c, 3 * MIN), 3 * MIN);
  let c2 = M.activityClock('l', 33 * MIN);
  c2 = M.activityTouch(c2, 35 * MIN);
  const act2 = M.activityStop(c2, 35 * MIN);
  const e2 = M.sessionEvent({ start: 33 * MIN, end: 35 * MIN, version: 'v', day: 'd', activity: act2 });
  assert.deepEqual([e1.min, e1.a, e1.s], [3, 3, 1]);
  assert.deepEqual([e2.min, e2.a, e2.s, e2.m], [2, 2, 1, { l: 2 }]);
});

test('v32: потолок MIN_MAX — a не больше урезанного min', () => {
  const pulses = Array.from({ length: 1400 }, (_, i) => (i + 1) * 30 * SEC); // 700 минут звука
  const act = run(pulses, 700 * MIN);
  const ev = evOf(act, 700 * MIN);
  assert.equal(ev.min, MIN_MAX);
  assert.equal(ev.a, MIN_MAX);
  assert.equal(Object.values(ev.m).reduce((x, y) => x + y, 0), MIN_MAX);
});

test('v32: больше 99 отрезков — считаются первые 99, сумма sl = s держится', () => {
  const touches = [];
  for (let i = 0; i < 150; i++) touches.push(i * 6 * MIN + 1, i * 6 * MIN + 30 * SEC); // 150 отрезков по 30 с, между ними 5,5 мин тишины
  const act = run(touches, 150 * 6 * MIN);
  const ev = evOf(act, 150 * 6 * MIN);
  assert.equal(ev.s, 99);
  assert.deepEqual(ev.sl, [99, 0, 0, 0, 0, 0]);
});

test('v32: часы не меняются на месте (как switchMode), пустые часы безопасны', () => {
  const c = M.activityClock('l', 0);
  const c2 = M.activityTouch(c, MIN);
  assert.equal(c.act, 0);
  assert.equal(c2.act, MIN);
  assert.equal(M.activityTouch(null, 1), null);
  assert.equal(M.activityMode(null, 'l', 1), null);
  assert.equal(M.activityStop(null, 1), null);
  assert.equal(M.activityClock('чепуха', 0).mode, 'o');
});

test('v32: поля события — ровно a, s, sl рядом с прежними; наружу только числа', () => {
  const act = run([2 * MIN, 4 * MIN], 5 * MIN, { mode: 'l' });
  const ev = evOf(act, 5 * MIN, { n: 7, tr: 'ru', ka: false });
  assert.deepEqual(Object.keys(ev).sort(), ['a', 'day', 'k', 'ka', 'm', 'min', 'n', 's', 'sl', 'tr', 'v']);
  assert.deepEqual([ev.a, ev.s, ev.sl, ev.m], [5, 1, [0, 0, 1, 0, 0, 0], { l: 5 }]);
  // Кривой итог активности не роняет событие и не даёт мусора.
  const bad = M.sessionEvent({ start: 0, end: 5 * MIN, version: 'v', day: 'd', activity: { act: NaN, sl: 'x', ms: null } });
  assert.deepEqual([bad.a, bad.s, bad.sl, 'm' in bad], [0, 0, [0, 0, 0, 0, 0, 0], false]);
});

test('v32: без activity событие — как в v30 (старый app.js с новым metrics.js)', () => {
  const ev = M.sessionEvent({ start: 0, end: 4 * MIN, version: 'morse-v31', day: 'd', modes: { l: 4 * MIN }, extra: { n: 5, tr: 'ru', ka: false } });
  assert.deepEqual(Object.keys(ev).sort(), ['day', 'k', 'ka', 'm', 'min', 'n', 'tr', 'v']);
  assert.deepEqual(ev.m, { l: 4 });
});

test('снимки v31 настоящие (main 510f30c), не правились', () => {
  const hash = (f) => {
    const raw = readFileSync(new URL(`../fixtures/v31/${f}`, import.meta.url), 'utf8');
    return createHash('sha256').update(raw.slice(raw.indexOf('\n') + 1)).digest('hex');
  };
  assert.equal(hash('metrics.js'), '6ef0b51ee1d2cd57a9411054e91c1c08efd4d2265ddfae94d99b9a92984f1649');
  assert.equal(hash('audio.js'), '160d7764eb677d1140d8f3a8abb82f78dda7ba9c402b503b04f4de385f79ab73');
});

test('v32: смешанный кэш, новый app.js + metrics.js v31 — новых функций нет, activity не мешает', () => {
  for (const f of ['activityClock', 'activityTouch', 'activityMode', 'activityStop']) assert.equal(typeof V31[f], 'undefined', f);
  const ev = V31.sessionEvent({ start: 0, end: 4 * MIN, version: 'morse-v32', day: 'd', modes: { l: 4 * MIN },
    extra: { n: 5, tr: 'ru', ka: true }, activity: { act: 4 * MIN, s: 1, sl: [0, 1, 0, 0, 0, 0], ms: { l: 4 * MIN } } });
  assert.deepEqual(Object.keys(ev).sort(), ['day', 'k', 'ka', 'm', 'min', 'n', 'tr', 'v']);
  assert.equal(ev.m.l, 4);
});

test('v32: откат на v31 — старый модуль читает очередь с a/s/sl и шлёт её как есть', () => {
  const st = fakeStorage();
  let meta = ensureId(emptyMeta());
  meta = enqueue(meta, evOf(run([2 * MIN], 3 * MIN, { mode: 'k' }), 3 * MIN, { n: 5, tr: 'ru', ka: false }));
  saveMeta(meta, st);
  const back = V31.loadMeta(st);
  assert.deepEqual(back, meta);
  const sent = V31.buildPayload(back).events[0];
  assert.deepEqual([sent.a, sent.s, sent.sl, sent.m], [3, 1, [0, 1, 0, 0, 0, 0], { k: 3 }]);
});

test('v32: старая очередь (события v31) уходит без изменений вместе с новыми', () => {
  let meta = ensureId(emptyMeta());
  const old = V31.sessionEvent({ start: 0, end: 7 * MIN, version: 'morse-v31', day: '2026-12-13', modes: { l: 7 * MIN }, extra: { n: 9, tr: 'ru', ka: false } });
  meta = enqueue(meta, old);
  meta = enqueue(meta, evOf(run([MIN], 2 * MIN), 2 * MIN));
  const p = buildPayload(meta);
  assert.deepEqual(p.events[0], old, 'событие v31 — как было, без a/s/sl задним числом');
  assert.ok('a' in p.events[1] && 's' in p.events[1] && 'sl' in p.events[1]);
});

test('v32: размер — полная очередь самых длинных событий режется по PAYLOAD_MAX и уходит целиком за несколько раз', () => {
  let meta = ensureId(emptyMeta());
  const sl = [17, 17, 17, 16, 16, 16]; // s = 99
  const ms = Object.fromEntries(MODES.map((k) => [k, 100 * MIN]));
  for (let i = 0; i < QUEUE_MAX; i++) {
    meta = enqueue(meta, M.sessionEvent({ start: 0, end: 600 * MIN, version: 'morse-v32.123456789x', day: '2026-12-14',
      extra: { n: 32, tr: 'en', ka: true }, activity: { act: 600 * MIN, sl, ms } }));
  }
  assert.equal(meta.queue[0].s, 99);
  let rounds = 0;
  let sent = 0;
  while (meta.queue.length && rounds < 10) {
    const p = buildPayload(meta);
    assert.ok(Buffer.byteLength(JSON.stringify(p)) <= PAYLOAD_MAX, `пакет ${Buffer.byteLength(JSON.stringify(p))} байт`);
    sent += p.events.length;
    meta = dropSent(meta, p.events.map((e) => e.k));
    rounds++;
  }
  assert.equal(sent, QUEUE_MAX);
  assert.ok(rounds <= 2, `ушло за ${rounds} пакета`);
});

test('v32: размер — обычная полная очередь (50 занятий по полчаса) уходит одним пакетом', () => {
  let meta = ensureId(emptyMeta());
  for (let i = 0; i < QUEUE_MAX; i++) {
    const act = run(Array.from({ length: 50 }, (_, j) => (j + 1) * 30 * SEC), 40 * MIN,
      { mode: 'l', switches: [[10 * MIN, 'k'], [20 * MIN, 'o']] });
    meta = enqueue(meta, M.sessionEvent({ start: 0, end: 40 * MIN, version: 'morse-v32', day: '2026-12-14',
      extra: { n: 32, tr: 'ru', ka: false }, activity: act }));
  }
  const p = buildPayload(meta);
  assert.equal(p.events.length, QUEUE_MAX, `тело ${Buffer.byteLength(JSON.stringify(p))} байт`);
});
