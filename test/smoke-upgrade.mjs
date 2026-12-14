// Дымовой тест ОБНОВЛЕНИЯ: приложение запускается на состоянии, записанном прежней версией.
// Это единственное развёртывание, которое реально важно — телефон папы. Обычный smoke.mjs
// начинает с чистого листа и этот путь не проходит вообще.
//
// Запуск: node test/smoke-upgrade.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { makeFakeAudio } from './fake-audio.mjs';
import { PAPA_OLD_STATE } from './fixtures-state.mjs';

const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.com/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

// Состояние прежней сборки: НЕТ полей lastFirst и settings.theme, и НЕ записаны вехи,
// хотя по числу освоенных знаков они давно заслужены.
// Само состояние лежит в test/fixtures-state.mjs (PAPA_OLD_STATE): его же берёт test/move.test.js.
const OLD_STATE = PAPA_OLD_STATE;
window.localStorage.setItem('boni_m_state', JSON.stringify(OLD_STATE));
// Очередь статистики, записанная v29 (четыре поля) и v31 (с m/n/tr/ka): телефон был без сети.
const OLD_QUEUE = { id: '0123456789abcdef', queue: [
  { k: 'a1b2c3d4', v: 'morse-v29', min: 12, day: '2026-11-27' },
  { k: 'e5f60718', v: 'morse-v29', min: 4, day: '2026-11-28' },
  { k: '9a8b7c6d', v: 'morse-v31', min: 7, day: '2026-12-13', m: { l: 5, o: 2 }, n: 9, tr: 'ru', ka: 0 },
] };
window.localStorage.setItem('boni_m_metrics', JSON.stringify(OLD_QUEUE));

const errors = [];
window.addEventListener('error', (e) => errors.push(e.error || e.message));
const setGlobal = (k, v) => { try { global[k] = v; } catch {} };
setGlobal('window', window);
setGlobal('document', document);
setGlobal('location', window.location);
setGlobal('localStorage', window.localStorage);
setGlobal('Blob', window.Blob);
setGlobal('Event', window.Event);
setGlobal('FileReader', window.FileReader || class { readAsText() {} });
global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.cancelAnimationFrame = global.cancelAnimationFrame;
window.confirm = () => true;
window.alert = () => {};
window.scrollTo = () => {};
window.AudioContext = makeFakeAudio().AudioContext; // звук «работает» (test/fake-audio.mjs)
window.URL.createObjectURL = () => 'blob:x';
window.URL.revokeObjectURL = () => {};

const text = () => document.querySelector('#screen').textContent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = () => JSON.parse(window.localStorage.getItem('boni_m_state'));

// Сеть заглушена: в JSDOM настоящий fetch Node ушёл бы на живой приёмник. Запоминаем,
// что приложение пыталось отправить, — на этом держится проверка «наружу ничего лишнего».
const sentOut = [];
global.fetch = async (url, opts = {}) => {
  sentOut.push({ url: String(url), body: String(opts.body || ''), keepalive: !!opts.keepalive });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

await import('../app/app.js');
await sleep(20);

let pass = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); pass++; console.log('  ✓', msg); };

// 1) Знакомство заново не предлагается — имя уже есть.
ok(!text().includes('Как вас зовут'), 'онбординг не показан: имя уже сохранено');
// Признак «ещё не занимался» у папы не срабатывает: кнопки главной — как раньше.
ok(text().includes('Продолжить обучение') && !text().includes('Начать обучение'),
  'главная папы: «Продолжить обучение», а не «Начать»');
ok(document.querySelector('#review') && !document.querySelector('#review').disabled,
  'главная папы: «Повторение пройденного» на месте и доступно');
ok(text().includes('Бонислав'), 'имя из старого состояния подхвачено');
ok(text().includes('Освоено: 20 из 32'), 'прогресс перенесён без потерь');

// 2) При запуске не выпадает никаких поздравлений.
ok(!document.querySelector('#overlay-root .overlay'), 'при обновлении не выпадает оверлей');

// 3) Заслуженные ранее вехи доначислены ТИХО и записаны в хранилище.
const afterStart = saved();
ok(afterStart.milestones.first4 === true, 'веха «первые 4 знака» доначислена при запуске');
ok(afterStart.milestones.half === true, 'веха «половина алфавита» доначислена при запуске');
ok(afterStart.settings.theme === 'auto', 'тема получила значение «как в телефоне»');
ok(afterStart.settings.metrics === true, 'статистика: у старого состояния настройка появилась и включена');
// Наборы напевов (v29): у папы напевы были включены — значит, «Обычные»; тумблер для старого кода цел.
ok(afterStart.settings.chantSet === 'classic' && afterStart.settings.showChants === true,
  'напевы: у старого состояния с включёнными напевами — «Обычные» (chantSet=classic, showChants=true)');
// Радиоигра: прежняя сборка поля puzzle не знала — это старый пользователь, плитке
// положена пометка «Новое». Колоды пусты, буквы и вехи не тронуты.
ok(afterStart.puzzle && afterStart.puzzle.isNew === true, 'Радиоигра: у старого состояния пометка «Новое» (isNew)');
ok(['word', 'msg', 'riddle', 'story'].every((c) => afterStart.puzzle[c].seen.length === 0
  && afterStart.puzzle[c].solved.length === 0 && afterStart.puzzle[c].last === null), 'Радиоигра: колоды пусты');
ok(afterStart.progress.ru.learnedCount === 20 && afterStart.progress.ru.perChar['Е'].total === 34,
  'Радиоигра: буквы и статистика знаков на месте');

// 4) Первый ответ на занятии не приносит поздравлений за прошлые заслуги.
document.querySelector('[data-tab="learn"]').click();
await sleep(30);
const optsBefore = [...document.querySelectorAll('#opts .opt')];
ok(optsBefore.length === 6, `на большом наборе ровно 6 кнопок (${optsBefore.length})`);

document.querySelector('#overlay-root').innerHTML = '';
for (let i = 0; i < 6; i++) {
  const btn = [...document.querySelectorAll('#opts .opt')].find((b) => !b.disabled);
  if (!btn) { await sleep(40); continue; }
  btn.click();
  await sleep(30);
  const overlay = document.querySelector('#overlay-root .overlay');
  // Открытие нового знака — законное событие. Одинокая «Новая веха!» за прошлые заслуги — нет.
  if (overlay && overlay.textContent.includes('Новая веха')) {
    assert.fail('после обновления выпало поздравление за прошлые заслуги: ' + overlay.textContent.trim());
  }
  document.querySelector('#nextbtn')?.click();
  await sleep(20);
}
ok(true, 'ответы на занятии не приносят поздравлений за прошлые заслуги');

// 5) Позывной с телефона папы («Boney M») никуда не делся: он и звучит в упражнении.
// 18 августа позывной стали брать из профиля — старое значение обязано пережить это,
// иначе у папы вместо своего позывного зазвучал бы чужой.
ok(saved().profile.callsign === 'Boney M', 'позывной из прежней сборки сохранён как есть');
{
  const { callsignDrillAvailable } = await import('../app/js/gamify.js');
  const t = saved().progress.ru;
  ok(callsignDrillAvailable(t, 'ru', saved().profile.callsign) === false,
    'до буквы Ы упражнение с позывным ещё закрыто (освоено 20 знаков)');
  ok(callsignDrillAvailable({ ...t, learnedCount: 21 }, 'ru', saved().profile.callsign) === true,
    'после Ы упражнение открывается — как и было до переделки');
}

// 6) Первый знак занятия записан — значит в следующий раз начнём с другого.
ok(typeof saved().progress.ru.lastFirst === 'string',
  `знак начала занятия сохранён («${saved().progress.ru.lastFirst}»)`);

// 7) Контрольная радиограмма: она открывается ровно на двадцати знаках — а в состоянии
// с телефона папы их ровно двадцать. Проверяем весь путь: кнопка → приём → разбор.
document.querySelector('[data-tab="home"]').click();
await sleep(30);
ok(document.querySelector('#radiogram'), 'главная: кнопка «Контрольная радиограмма» на месте');
document.querySelector('#radiogram').click();
await sleep(30);
ok(text().includes('группами по пять знаков'), 'радиограмма: экран подготовки открылся');
document.querySelector('#start').click();
await sleep(60);
const rgField = document.querySelector('#rg-input');
ok(rgField, 'радиограмма: поле для записи принятого');
const sentText = window.__rgText || '';
ok(sentText.split(' ').every((g) => g.length === 5), `радиограмма: группы по пять знаков («${sentText}»)`);
// Пишем принятое верно, но с одной опиской: разбор обязан показать ровно одну ошибку,
// а не лавину из-за сдвига.
const plain = sentText.replace(/\s+/g, '');
rgField.value = plain.slice(0, 2) + plain.slice(3);   // один знак пропущен
document.querySelector('#rg-done').click();
await sleep(40);
ok(text().includes('Радиограмма принята'), 'радиограмма: с одной опиской — принята');
ok(text().includes('Ошибок: 1') || text().includes('Ошибок:  1'), `радиограмма: ровно одна ошибка (${text().match(/Ошибок:\s*\d+/)?.[0]})`);
ok(saved().records.radiogramCpm > 0, 'радиограмма: рекорд скорости записан');
ok(saved().milestones.radiogram === true, 'радиограмма: веха за принятую радиограмму');

// Радиоигра: на главной у старого пользователя — пометка «Новое» на плитке. После входа
// в режим она гаснет, в том числе после перезапуска. Буквы и вехи при этом на месте,
// и никаких поздравлений за прошлые заслуги.
{
  document.querySelector('#leave').click(); // из разбора радиограммы — на главную
  await sleep(30);
  const tile = document.querySelector('#puzzle');
  ok(tile && tile.querySelector('.pill-new')?.textContent.trim() === 'Новое', 'главная: на плитке «Радиоигра» пометка «Новое»');
  ok(saved().puzzle.isNew === true, 'пока в режим не входили, isNew сохраняется');
  tile.click();
  await sleep(20);
  ok(document.querySelectorAll('.pz-cat').length === 4, 'Радиоигра: вход с плитки — выбор категорий');
  ok(saved().puzzle.isNew === false, 'Радиоигра: после входа isNew=false записан в хранилище');
  document.querySelector('#back').click();
  await sleep(20);
  ok(document.querySelector('#puzzle') && !document.querySelector('#puzzle .pill-new'), 'главная: после входа пометки «Новое» нет');
  ok(!document.querySelector('#overlay-root .overlay'), 'вход в режим и возврат не вызывают поздравлений');

  const { load } = await import('../app/js/state.js');
  const st = saved();
  st.puzzle.word.solved = ['w01'];
  window.localStorage.setItem('boni_m_state', JSON.stringify(st));
  const again = load(window.localStorage);
  ok(again.puzzle.isNew === false, 'Радиоигра: после входа и перезапуска пометки «Новое» нет');
  ok(again.puzzle.word.solved[0] === 'w01', 'Радиоигра: разгаданное переживает перезапуск');
  ok(again.milestones.first4 === true && again.milestones.radiogram === true
    && again.progress.ru.learnedCount >= 20 && again.progress.ru.perChar['Е'].total >= 34,
    'Радиоигра: вехи и буквы на месте после перезапуска');
}

// 9) «Я уже знаю азбуку» (1.10.2026): у папы отметки нет — всё как было.
{
  const { KOCH_ORDER_RU } = await import('../app/js/data.js');
  const learned20 = KOCH_ORDER_RU.slice(0, 20);
  ok(saved().settings.knowsAll === false, 'знаю азбуку: в старом состоянии отметки нет');
  ok([...sentText.replace(/\s+/g, '')].every((ch) => learned20.includes(ch)),
    'знаю азбуку: без отметки радиограмма — только из освоенных букв, как раньше');
  document.querySelector('[data-tab="home"]').click(); await sleep(20);
  document.querySelector('#gear').click(); await sleep(20);
  ok(document.querySelector('#knows') && !text().includes('Включено: радиограмма'),
    'знаю азбуку: в настройках кнопка, а не «Включено»');
  ok(document.querySelector('#chants-classic')?.classList.contains('active')
    && document.querySelectorAll('[data-chants].active').length === 1, 'напевы: в настройках выбрано «Обычные»');
  ok(!document.querySelector('#move-card') && document.querySelector('#m-new-card'),
    'переезд: на адресе example.com (роль «другое») карточек старого адреса нет, приём есть');
}

// 10) Длинная радиограмма (morse-v26): у папы прежний выбор, рекорд и веха «Короткой»
// переживают заход в «Длинную» с ошибками.
{
  document.querySelector('[data-tab="home"]').click(); await sleep(20);
  document.querySelector('#radiogram').click(); await sleep(20);
  ok(document.querySelector('[data-dur="short"]').classList.contains('active'), 'длинная: на подготовке активна «Короткая», как у папы было');
  ok(!document.querySelector('[data-groups]'), 'длинная: ряда «Сколько групп» нет');
  ok(saved().settings.radiogramLong === false && saved().settings.radiogramGroups === 30,
    'длинная: в сохранённом состоянии radiogramLong=false, radiogramGroups=30');
  const rec = saved().records.radiogramCpm, pts = saved().profile.points;
  ok(rec > 0 && saved().milestones.radiogram === true, 'рекорд и веха «Короткой» на месте до захода в «Длинную»');
  document.querySelector('[data-dur="long"]').click(); await sleep(10);
  document.querySelector('#start').click();
  for (let t = 0; t < 8000 && !window.__rgDebug.ended; t += 10) await sleep(10);
  ok(window.__rgDebug.ended, 'длинная: передача дозвучала');
  document.querySelector('#rg-input').value = 'ЖЖЖЖЖ ЖЖЖЖЖ';
  document.querySelector('#rg-done').click(); await sleep(20);
  ok(text().includes('Тренировка') && !text().includes('не принята'), 'длинная с ошибками: разбор тренировки, без вердикта');
  ok(saved().records.radiogramCpm === rec && saved().profile.points === pts && saved().milestones.radiogram === true,
    'рекорд, очки и веха «Короткой» на месте после «Длинной» с ошибками');
  document.querySelector('#leave').click(); await sleep(20);
}

// 11) Старая очередь статистики (v29) уходит как была: те же события, тот же номер установки.
{
  const { PINGS_URL } = await import('../app/js/support.js');
  sentOut.length = 0;
  window.dispatchEvent(new window.Event('online')); await sleep(30);
  const ping = sentOut.find((r) => r.url === PINGS_URL);
  ok(ping, 'статистика: старая очередь уходит после обновления');
  assert.deepEqual(JSON.parse(ping.body), { id: OLD_QUEUE.id, from: 'app', events: OLD_QUEUE.queue });
  ok(true, 'статистика: события v29 и v31 ушли без изменений, номер установки прежний');
  ok(JSON.parse(window.localStorage.getItem('boni_m_metrics')).queue.length === 0, 'статистика: после ответа сервера очередь пуста');
  // Новое занятие (v32) — уже с часами активности: a, s, sl.
  sentOut.length = 0;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new window.Event('visibilitychange')); await sleep(30);
  const fresh = sentOut.find((r) => r.url === PINGS_URL);
  const ev = fresh && JSON.parse(fresh.body).events;
  ok(ev && ev.length === 1 && Number.isInteger(ev[0].a) && Number.isInteger(ev[0].s) && Array.isArray(ev[0].sl) && ev[0].sl.length === 6,
    'статистика: новое занятие уходит с a, s, sl');
  ok(ev[0].a <= ev[0].min && ev[0].sl.reduce((x, y) => x + y, 0) === ev[0].s, 'статистика: a ≤ min, сумма sl = s');
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new window.Event('visibilitychange')); await sleep(20);
}

assert.equal(errors.length, 0, 'необработанные ошибки: ' + errors.map(String).join(' | '));
console.log(`\nДымовой тест обновления пройден: ${pass} проверок, ошибок ${errors.length}`);
