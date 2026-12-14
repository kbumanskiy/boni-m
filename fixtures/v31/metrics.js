// Снимок app/js/metrics.js из main 510f30c (morse-v31, в проде с 13.12.2026). Не править: сверка хэша — test/metrics.test.js, смешанный кэш — test/smoke-stats-mixed-v31.mjs.
// Статистика использования (решение Кости, 14 сентября 2026; разбивка по разделам — 29.11.2026).
//
// Наружу уходит: случайный номер установки, версия приложения, сколько минут длилось
// занятие и дата; с v30 ещё минуты по разделам (m), сколько букв освоено (n), какой
// курс — русский или латиница (tr) и включено ли «Я уже знаю азбуку» (ka).
// Ни имени, ни позывного, ни текста, ни времени суток. Отдельный ключ localStorage:
// статистика не должна трогать boni_m_state с его миграцией и резервной копией.
//
// Занятие без сети работает как раньше: событие лежит в очереди и уходит, когда
// сеть появится. Сервер недоступен — приложение этого не замечает.

export const METRICS_KEY = 'boni_m_metrics';
export const QUEUE_MAX = 50;   // больше — значит человек месяцами офлайн; старое не нужно
export const MIN_MAX = 600;    // занятие дольше десяти часов — это забытый телефон, а не занятие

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

// Одно занятие: от открытия до сворачивания. Ключ k нужен серверу, чтобы склеить
// повтор: ответ мог не дойти, и событие уйдёт ещё раз при следующем открытии.
// modes (миллисекунды по разделам) и extra ({ n, tr, ka }) необязательны: без них
// событие — прежние четыре поля, как его ждёт старый app.js при смешанном кэше.
export function sessionEvent({ start, end, version, day, modes, extra }) {
  const ms = Number(end) - Number(start);
  const min = Number.isFinite(ms) && ms > 0 ? Math.min(MIN_MAX, Math.round(ms / 60000)) : 0;
  const ev = { k: newHex(4), v: String(version || '').slice(0, 20), min, day: String(day || '').slice(0, 10) };
  if (modes && typeof modes === 'object') ev.m = splitMinutes(modes, min);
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
// влезает в PAYLOAD_MAX (обычная полная очередь — целиком); остальное уйдёт следующим разом (dropSent снимает только ушедшее).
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
