// Статистика использования (решение Кости, 14 сентября 2026; разбивка по разделам — 29.11.2026).
//
// Наружу уходит: случайный номер установки, версия приложения, сколько минут длилось
// занятие и дата; с v30 ещё минуты по разделам (m), сколько букв освоено (n), какой
// курс — русский или латиница (tr) и включено ли «Я уже знаю азбуку» (ka).
// С v32 — минуты, когда человек действительно занимался (a), сколько было отрезков
// занятия (s) и их длины корзинами (sl); минуты по разделам m считаются на этих же часах.
// Ни имени, ни позывного, ни текста, ни времени суток. Отдельный ключ localStorage:
// статистика не должна трогать boni_m_state с его миграцией и резервной копией.
//
// Занятие без сети работает как раньше: событие лежит в очереди и уходит, когда
// сеть появится. Сервер недоступен — приложение этого не замечает.

export const METRICS_KEY = 'boni_m_metrics';
export const QUEUE_MAX = 50;   // больше — значит человек месяцами офлайн; старое не нужно
export const MIN_MAX = 600;    // занятие дольше десяти часов — это забытый телефон, а не занятие
// Простой (решение Кости 14.12.2026, ТЗ-статистика-v31.md, делается в v32): промежуток
// между двумя соседними сигналами активности длиннее пяти минут не засчитывается вовсе.
// Почему 5, а не 3: минута-две без касаний над карточкой «Азбуки» или над буквой — обычное
// дело. Почему не 10: забытая на главной вкладка набирала бы по 10 лишних минут на заход.
export const IDLE_MS = 5 * 60000;
// Пока звучит морзянка, app.js раз в PULSE_MS засчитывает «пульс»: радиограмму на 50 групп
// пишут на бумаге, не касаясь экрана, и это занятие, а не простой. Пульс чаще IDLE_MS.
export const PULSE_MS = 30000;
// Корзины длины отрезка (sl), минуты: <1, 1–4, 5–14, 15–29, 30–59, 60+. Граница — по
// миллисекундам, а не по округлённым минутам: 4 мин 50 с — это ещё «1–4».
export const SEG_EDGES = [1, 5, 15, 30, 60];
const SEG_COUNT_MAX = 99;

const randomBytes = (n) => {
  const b = new Uint8Array(n);
  try { if (globalThis.crypto && crypto.getRandomValues) { crypto.getRandomValues(b); return b; } } catch {}
  for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
  return b;
};

export function newHex(bytes, source = randomBytes) {
  return Array.from(source(bytes), (x) => x.toString(16).padStart(2, '0')).join('');
}

export function emptyMeta() {
  return { id: '', queue: [] };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function getStorage(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function loadMeta(storage) {
  const store = getStorage(storage);
  if (!store) return emptyMeta();
  try {
    const raw = JSON.parse(store.getItem(METRICS_KEY) || 'null');
    if (!isObj(raw)) return emptyMeta();
    return {
      id: typeof raw.id === 'string' && /^[0-9a-f]{16}$/.test(raw.id) ? raw.id : '',
      queue: Array.isArray(raw.queue) ? raw.queue.filter(isObj).slice(-QUEUE_MAX) : [],
    };
  } catch {
    return emptyMeta();
  }
}

export function saveMeta(meta, storage) {
  const store = getStorage(storage);
  if (!store) return false;
  try { store.setItem(METRICS_KEY, JSON.stringify(meta)); return true; } catch { return false; }
}

export function ensureId(meta) {
  return meta.id ? meta : { ...meta, id: newHex(8) };
}

// ——— Минуты по разделам ———
// Разделы — как они называются в интерфейсе (ключ — одна буква, чтобы пакет был коротким):
//   l — «Учиться» (и «Повторение», и упражнение «Свой позывной»);
//   k — «Ключ» (оба режима: «Тренировка» и «Свободно»);
//   r — «Радиограмма» (контрольная и длинная);
//   g — «Радиоигра»;
//   a — «Азбука» (таблица, прослушивание знаков);
//   o — остальное: главная, «Журнал», настройки, знакомство, перенос.
// Без «o» сумма не сошлась бы с min: min считается от открытия до сворачивания, а не
// только пока идёт упражнение.
export const MODES = ['l', 'k', 'r', 'g', 'a', 'o'];

// Часы разделов в памяти (не в localStorage — как и начало занятия): раздел и с какого момента.
export function modeClock(mode, now) {
  return { mode: MODES.includes(mode) ? mode : 'o', at: Number(now), ms: {} };
}

// Сменился экран: время до этого момента — прежнему разделу.
export function switchMode(clock, mode, now) {
  if (!clock) return clock;
  const d = Number(now) - clock.at;
  const ms = { ...clock.ms };
  if (Number.isFinite(d) && d > 0) ms[clock.mode] = (ms[clock.mode] || 0) + d;
  return { mode: MODES.includes(mode) ? mode : 'o', at: Number(now), ms };
}

// Раскладывает ровно min минут по разделам пропорционально их времени (наибольшие остатки):
// округлять каждый раздел отдельно нельзя — три раздела по 0,4 минуты дали бы 0 при min = 1.
// Нулевые разделы не пишутся; min = 0 — пустой объект.
export function splitMinutes(ms, min) {
  const keys = MODES.filter((k) => Number.isFinite(ms?.[k]) && ms[k] > 0);
  const total = keys.reduce((s, k) => s + ms[k], 0);
  const out = {};
  if (!(min > 0) || !(total > 0)) return out;
  const parts = keys.map((k) => { const q = (min * ms[k]) / total; return { k, n: Math.floor(q), r: q - Math.floor(q) }; });
  let left = min - parts.reduce((s, p) => s + p.n, 0);
  [...parts].sort((x, y) => y.r - x.r || MODES.indexOf(x.k) - MODES.indexOf(y.k))
    .forEach((p) => { if (left > 0) { p.n += 1; left -= 1; } });
  for (const p of parts) if (p.n > 0) out[p.k] = p.n;
  return out;
}

// ——— Часы активности (с v32) ———
// Сигнал активности — касание, нажатие клавиши, телеграфный ключ, пульс звука, а также
// само открытие (или возврат из фона): человек только что коснулся значка.
// Промежуток от прошлого сигнала до нового засчитывается целиком, если не длиннее IDLE_MS,
// и не засчитывается вовсе, если длиннее — тогда отрезок занятия закрывается и с нового
// сигнала начинается следующий. Хвост от последнего сигнала до сворачивания — по тому же
// правилу. Время по разделам копится в pend и уходит в зачёт, только если промежуток засчитан:
// раздел, где был простой, минут не получает.
//
// Часы живут в памяти (как sessionStart), в localStorage не пишутся. Поля:
//   last — время последнего сигнала; mode/at — текущий раздел и с какого момента он считается;
//   pend — мс по разделам с последнего сигнала; ms — засчитанные мс по разделам;
//   act — засчитано всего; cur — длина текущего отрезка; s/sl — закрытые отрезки (счётчик и корзины).
export function activityClock(mode, now) {
  const t = Number(now);
  return { last: t, mode: MODES.includes(mode) ? mode : 'o', at: t, pend: {}, ms: {}, act: 0, cur: 0, s: 0, sl: [0, 0, 0, 0, 0, 0] };
}

const addTo = (obj, k, d) => { if (Number.isFinite(d) && d > 0) obj[k] = (obj[k] || 0) + d; };

function closeSegment(c) {
  if (c.cur > 0 && c.s < SEG_COUNT_MAX) {
    const min = c.cur / 60000;
    let b = SEG_EDGES.findIndex((e) => min < e);
    if (b < 0) b = SEG_EDGES.length;
    c.s += 1;
    c.sl[b] += 1;
  }
  c.cur = 0;
}

// Копия, чтобы прежнее значение часов не менялось (как switchMode).
const copy = (c) => ({ ...c, pend: { ...c.pend }, ms: { ...c.ms }, sl: [...c.sl] });

// Сигнал активности в момент now.
export function activityTouch(clock, now) {
  if (!clock) return clock;
  const t = Number(now);
  if (!Number.isFinite(t)) return clock;
  const c = copy(clock);
  addTo(c.pend, c.mode, t - c.at);
  const gap = t - c.last;
  if (gap >= 0 && gap <= IDLE_MS) {
    c.act += gap; c.cur += gap;
    for (const [k, d] of Object.entries(c.pend)) addTo(c.ms, k, d);
  } else {
    // Простой — или часы телефона перевели назад: промежуток не засчитываем.
    closeSegment(c);
  }
  c.pend = {}; c.last = t; c.at = t;
  return c;
}

// Сменился экран: время до этого момента — прежнему разделу (пока условно, до следующего сигнала).
export function activityMode(clock, mode, now) {
  if (!clock) return clock;
  const t = Number(now);
  const c = copy(clock);
  if (Number.isFinite(t)) { addTo(c.pend, c.mode, t - c.at); c.at = Math.max(c.at, t); }
  c.mode = MODES.includes(mode) ? mode : 'o';
  return c;
}

// Конец занятия (сворачивание): хвост по правилу простоя, последний отрезок закрывается.
// Итог — для sessionEvent({ activity }).
export function activityStop(clock, now) {
  if (!clock) return null;
  const c = activityTouch(clock, now);
  closeSegment(c);
  return { ms: c.ms, act: c.act, s: c.s, sl: c.sl };
}

// Одно занятие: от открытия до сворачивания. Ключ k нужен серверу, чтобы склеить
// повтор: ответ мог не дойти, и событие уйдёт ещё раз при следующем открытии.
// modes (миллисекунды по разделам) и extra ({ n, tr, ka }) необязательны: без них
// событие — прежние четыре поля, как его ждёт старый app.js при смешанном кэше.
// activity (итог activityStop, с v32) — тоже необязателен. С ним в событии a, s, sl,
// а m раскладывает ровно a минут по засчитанному времени разделов (при a = 0 m нет вовсе);
// без него m, как в v30, раскладывает min по modes.
export function sessionEvent({ start, end, version, day, modes, extra, activity }) {
  const ms = Number(end) - Number(start);
  const min = Number.isFinite(ms) && ms > 0 ? Math.min(MIN_MAX, Math.round(ms / 60000)) : 0;
  const ev = { k: newHex(4), v: String(version || '').slice(0, 20), min, day: String(day || '').slice(0, 10) };
  if (activity && typeof activity === 'object') {
    const act = Number(activity.act);
    const a = Number.isFinite(act) && act > 0 ? Math.min(min, Math.round(act / 60000)) : 0;
    ev.a = a;
    const sl = Array.isArray(activity.sl) && activity.sl.length === 6
      ? activity.sl.map((x) => (Number.isInteger(x) && x > 0 ? Math.min(SEG_COUNT_MAX, x) : 0)) : [0, 0, 0, 0, 0, 0];
    ev.s = Math.min(SEG_COUNT_MAX, sl.reduce((x, y) => x + y, 0));
    ev.sl = sl;
    if (a > 0) ev.m = splitMinutes(activity.ms, a);
  } else if (modes && typeof modes === 'object') ev.m = splitMinutes(modes, min);
  if (extra && typeof extra === 'object') {
    const n = Math.round(Number(extra.n));
    if (Number.isFinite(n) && n >= 0) ev.n = Math.min(99, n);
    if (extra.tr === 'ru' || extra.tr === 'en') ev.tr = extra.tr;
    if (extra.ka !== undefined) ev.ka = extra.ka ? 1 : 0;
  }
  return ev;
}

export function enqueue(meta, event) {
  return { ...meta, queue: [...meta.queue, event].slice(-QUEUE_MAX) };
}

// Приёмник не берёт тело больше 8 КБ (BODY_MAX в MorseSite73/server/feedback.mjs) и рвёт
// соединение — тогда очередь не ушла бы никогда. Поэтому в один пакет — только то, что
// влезает в PAYLOAD_MAX; остальное уйдёт следующим разом (dropSent снимает только ушедшее).
// С полями v32 (a, s, sl) полная очередь из 50 длинных событий может уйти в два пакета.
export const PAYLOAD_MAX = 7500; // запас ~700 байт до 8192
const bytes = (v) => {
  const t = JSON.stringify(v);
  try { return new TextEncoder().encode(t).length; } catch { return t.length * 3; }
};

export function buildPayload(meta) {
  if (!meta.id || !meta.queue.length) return null;
  const events = [];
  let size = bytes({ id: meta.id, from: 'app', events: [] });
  for (const e of meta.queue) {
    const len = bytes(e) + 1;
    if (events.length && size + len > PAYLOAD_MAX) break;
    events.push(e); size += len;
  }
  return { id: meta.id, from: 'app', events };
}

export function dropSent(meta, sentKeys) {
  const gone = new Set(sentKeys);
  return { ...meta, queue: meta.queue.filter((e) => !gone.has(e.k)) };
}

export function metricsOn(settings) {
  return !settings || settings.metrics !== false;
}

// Сегодняшняя дата по часам телефона — для сводки нужен день, а не момент.
export function localDay(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
