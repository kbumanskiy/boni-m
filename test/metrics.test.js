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
import * as OLD from '../fixtures/v29/metrics.js';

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
