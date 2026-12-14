// Дымовой тест статистики по разделам (29.11.2026, v30; часы активности — v32, 14.12.2026).
//
//  1. Обновление: в телефоне лежит очередь событий v29 (четыре поля) и v31 (с m/n/tr/ka) —
//     она уходит как была, новые поля задним числом не дописываются.
//  2. Минуты по разделам с v32 копятся на часах активности и уходят при сворачивании:
//     сумма по разделам = a (не min), раздел, где был простой дольше 5 минут, минут не получает;
//     плюс a, s, sl и прежние n (освоено букв), tr (курс), ka («Я уже знаю азбуку»).
//     Касания в тесте — щелчки T.click (приложение слушает и click: экранный диктор
//     нажимает без pointerdown).
//  3. Выключатель в настройках по-прежнему выключает всё.
//  Подробнее о простое — test/smoke-stats-idle.mjs.
//
// Часы приложения сдвигаем вручную (Date.now + сдвиг): ждать минуты по-настоящему незачем.
// Запуск: node test/smoke-stats.mjs
import { boot, mkState } from './move-harness.mjs';
import * as OLD from '../fixtures/v29/metrics.js';
import * as V31 from '../fixtures/v31/metrics.js';
import { PINGS_URL } from '../app/js/support.js';

const realNow = Date.now;
let shift = 0;
const MIN = 60000;

// Очередь, записанная v29: два занятия без сети.
let oldMeta = OLD.ensureId(OLD.emptyMeta());
oldMeta = OLD.enqueue(oldMeta, OLD.sessionEvent({ start: 0, end: 6 * MIN, version: 'morse-v29', day: '2026-11-27' }));
oldMeta = OLD.enqueue(oldMeta, OLD.sessionEvent({ start: 0, end: 3 * MIN, version: 'morse-v29', day: '2026-11-28' }));
// И одно, записанное v31 (с разделами и доп. полями, без a/s/sl).
oldMeta = V31.enqueue(oldMeta, V31.sessionEvent({ start: 0, end: 7 * MIN, version: 'morse-v31', day: '2026-12-13',
  modes: { l: 7 * MIN }, extra: { n: 9, tr: 'ru', ka: false } }));

const st = await mkState('Тест', 30, {});
st.settings.knowsAll = true; // радиограмма открыта сразу — проверим и её раздел
const T = await boot({
  url: 'https://example.com/', name: 'smoke-stats',
  store: { boni_m_state: JSON.stringify(st), boni_m_metrics: JSON.stringify(oldMeta) },
  beforeImport: () => { Date.now = () => realNow() + shift; },
});
const { window, document } = T;
const pings = () => T.sentOut.filter((r) => r.url === PINGS_URL);
const meta = () => JSON.parse(T.store('boni_m_metrics'));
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
const wait = (min) => { shift += min * MIN; };
const tab = async (t) => { T.click(`[data-tab="${t}"]`); await T.sleep(20); };

// ——— 1. Старая очередь уходит как была ———
T.ok(T.$('#continue'), 'главная открылась');
window.dispatchEvent(new window.Event('online'));
await T.sleep(30);
T.ok(pings().length === 1, 'старая очередь: при появлении сети ушёл один пакет');
const first = JSON.parse(pings()[0].body);
T.eq(first, { id: oldMeta.id, from: 'app', events: oldMeta.queue }, 'старая очередь: события v29 и v31 ушли без изменений, номер установки тот же');
T.ok(first.events.every((x) => !('a' in x) && !('s' in x) && !('sl' in x)), 'старая очередь: a/s/sl задним числом не дописаны');
T.eq(meta().queue, [], 'старая очередь: после ответа сервера очередь пуста');
T.eq(meta().id, oldMeta.id, 'старая очередь: номер установки не сменился');

// ——— 2. Минуты по разделам ———
T.sentOut.length = 0;
wait(2);                                    // главная — «остальное»
await tab('learn'); wait(4);                // «Учиться»
await tab('key'); wait(3);                  // «Ключ», тренировка
T.click('[data-m="free"]'); await T.sleep(20);
wait(1);                                    // «Ключ», свободно — тот же раздел
await tab('ref'); wait(2);                  // «Азбука»
await tab('home');
T.click('#radiogram'); await T.sleep(20); wait(4);   // «Радиограмма»
T.click('#back'); await T.sleep(20);
T.ok(T.$('#continue'), 'из радиограммы вернулись на главную');
T.click('#puzzle'); await T.sleep(20); wait(6);      // «Радиоигра»: 6 минут без касаний — простой
T.click('#gear'); await T.sleep(20); wait(1);        // настройки из Радиоигры — «остальное»
T.click('#back'); await T.sleep(20); wait(2);        // обратно в Радиоигру
await hide();
const p2 = pings();
T.ok(p2.length === 1, 'разделы: при сворачивании ушёл пакет');
const ev = JSON.parse(p2[0].body).events;
T.ok(ev.length === 1, 'разделы: одно событие за занятие');
const e = ev[0];
T.eq(e.m, { o: 3, l: 4, k: 4, a: 2, r: 4, g: 2 }, 'разделы: минуты легли по своим разделам, 6 минут простоя в Радиоигре не засчитаны');
T.ok(e.min === 25, `min — время открытым, как раньше: 25 (пришло ${e.min})`);
T.ok(e.a === 19 && Object.values(e.m).reduce((s, x) => s + x, 0) === e.a, `разделы: сумма по разделам = a (19), пришло a ${e.a}`);
T.ok(e.s === 2, 'отрезки: простой разрезал занятие на два');
T.eq(e.sl, [0, 1, 0, 1, 0, 0], 'отрезки: 16 минут (15–29) и 3 минуты (1–4)');
T.ok(e.n === 4 && e.tr === 'ru' && e.ka === 1, 'доп. поля: освоено 4 буквы, курс ru, «Я уже знаю азбуку» включено');
T.eq(Object.keys(e).sort(), ['a', 'day', 'k', 'ka', 'm', 'min', 'n', 's', 'sl', 'tr', 'v'], 'в событии ровно эти поля');
const body = p2[0].body;
T.ok(!body.includes('Тест') && !body.includes('callsign') && !body.includes('profile') && !/T\d\d:/.test(body),
  'наружу ни имени, ни позывного, ни времени суток');
T.eq(meta().queue, [], 'разделы: после ответа очередь пуста');

// Новое занятие после возврата начинается с того раздела, где человек был.
await show();
T.sentOut.length = 0;
wait(3);
await hide();
T.eq(JSON.parse(pings()[0].body).events[0].m, { g: 3 }, 'после возврата из фона минуты идут тому же разделу (Радиоигра)');
T.ok(JSON.parse(pings()[0].body).events[0].a === 3, 'открытие — сигнал: 3 минуты после возврата без касаний засчитаны');

// Короткое занятие (меньше полминуты): min = 0, разделов нет.
await show();
T.sentOut.length = 0;
await hide();
const short = JSON.parse(pings()[0].body).events[0];
T.ok(short.min === 0 && short.a === 0 && !('m' in short), 'короткое занятие: min = 0, a = 0, разделов нет');
T.ok(short.s === 1 && short.sl[0] === 1, 'короткое занятие: один отрезок «меньше минуты» (открыли и сразу закрыли)');

// ——— 3. Выключатель ———
await show();
T.click('#back'); await T.sleep(20);
T.click('#gear'); await T.sleep(20);
T.click('#stats'); await T.sleep(20);
T.ok(T.saved().settings.metrics === false, 'выключатель: статистика выключена');
T.sentOut.length = 0;
wait(10);
await hide();
T.ok(pings().length === 0, 'выключатель: при сворачивании ничего не ушло');
T.eq(meta().queue, [], 'выключатель: ничего не накопилось');
await show();
T.click('#stats'); await T.sleep(20);
T.sentOut.length = 0;
wait(2);
await hide();
const back = JSON.parse(pings()[0].body).events;
T.ok(back.length === 1 && back[0].min === 2 && back[0].a === 2 && back[0].m.o === 2, 'включили снова: уходит только новое занятие, без выключенных минут');

Date.now = realNow;
T.finish();
