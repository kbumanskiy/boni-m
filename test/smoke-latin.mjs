// Сценарии прогресса для правки «латиница 26 из 32» (письмо Андрея 13.12.2026, ДОРАБОТКИ.md, H22).
// Латинский курс — 26 букв, но главная, «Журнал», звание «Мастер ключа» и веха «Освоен весь
// алфавит» считали от русских 32. Правка меняет то, что засчитывается из сохранённого состояния,
// поэтому каждый сценарий — запуск приложения на готовом состоянии, как после обновления:
//   ru31     — русский, 31 буква: всё как раньше (31 из 32, вехи и очки не тронуты);
//   ru32     — русский, весь алфавит и веха уже есть: «Мастер ключа», ничего не начислено заново;
//   en26     — латиница, 26 букв, точность от 90%: веха «весь алфавит» и «Мастер ключа» приходят
//              МОЛЧА при запуске (+10 очков ровно), прогресс цел, на занятии поздравления нет;
//   en26low  — латиница, 26 букв, точность ниже 90%: веха есть, звание «Опытный оператор»;
//   en20     — латиница, 20 букв: без изменений, кроме подписи «20 из 26»;
//   en10knows — латиница, 10 букв, «Я уже знаю азбуку»: вехи не начислены, «10 из 26»;
//   switch   — курс сейчас русский (10 букв), латиница пройдена (26): при запуске ничего; при
//              выборе латиницы в настройках веха приходит МОЛЧА, на занятии поздравления нет;
//   mixed    — смешанный кэш: новый app.js со старым gamify.js (v30, fixtures/v30/): запуск
//              не падает, счётчик «26 из 26», звание и веха — по-старому (без «Мастера»).
// Каждый сценарий — отдельный процесс (app.js держит состояние в модуле).
// Запуск: node test/smoke-latin.mjs           (все сценарии)
//         node test/smoke-latin.mjs en26      (один)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const SCENARIOS = ['ru31', 'ru32', 'en26', 'en26low', 'en20', 'en10knows', 'switch', 'mixed'];
const only = process.argv[2];

if (!only) {
  const self = new URL(import.meta.url).pathname;
  let total = 0, bad = 0;
  for (const s of SCENARIOS) {
    const r = spawnSync(process.execPath, [self, s], { encoding: 'utf8' });
    const m = /: (\d+) проверок/.exec(r.stdout || '');
    total += m ? +m[1] : 0;
    if (r.status !== 0) { bad++; console.log(`✗ ${s}\n${(r.stdout || '').split('\n').slice(-8).join('\n')}\n${(r.stderr || '').slice(0, 1500)}`); }
    else console.log(`✓ ${s}: ${m ? m[1] : 0} проверок`);
  }
  console.log(`\nЛатиница: сценариев ${SCENARIOS.length}, проверок ${total}, упавших ${bad}`);
  process.exit(bad ? 1 : 0);
}

if (!SCENARIOS.includes(only)) { console.error(`нет сценария ${only}`); process.exit(2); }

// Смешанный кэш: app.js новый, gamify.js — из v30. Подменяем модуль под тем же каталогом
// (app/js/gamify.js?v30), чтобы его относительные импорты (data.js, callsign.js) нашлись.
if (only === 'mixed') {
  const oldSrc = readFileSync(new URL('../fixtures/v30/gamify.js', import.meta.url), 'utf8');
  const oldUrl = new URL('../app/js/gamify.js?v30', import.meta.url).href;
  registerHooks({
    resolve(spec, ctx, next) {
      if (ctx.parentURL && ctx.parentURL.endsWith('/app/app.js') && spec === './js/gamify.js') {
        return { url: oldUrl, shortCircuit: true };
      }
      return next(spec, ctx);
    },
    load(u, ctx, next) {
      if (u === oldUrl) return { format: 'module', source: oldSrc, shortCircuit: true };
      return next(u, ctx);
    },
  });
}

const { boot } = await import('./move-harness.mjs');
const { migrate } = await import('../app/js/state.js');

const ACC_HIGH = { E: { correct: 95, total: 100 }, T: { correct: 48, total: 50 } };   // 95%
const ACC_LOW = { E: { correct: 80, total: 100 }, T: { correct: 40, total: 50 } };    // 80%
const RU_HIGH = { 'Е': { correct: 95, total: 100 }, 'Т': { correct: 48, total: 50 } };
const CHAR_MS = { first4: true, half: true, allDigits: true };

function seed(kind) {
  const base = { profile: { name: 'Андрей', callsign: '', points: 500 }, totalSeconds: 7200,
    streak: { current: 2, longest: 9, lastActiveDate: '2026-12-12' },
    history: [{ date: '2026-12-12', answers: 20, accuracyPct: 92 }] };
  const tr = (n, perChar) => ({ learnedCount: n, digitsLearned: 10, perChar, recent: Array(20).fill(1), parked: [], lastFirst: null });
  switch (kind) {
    case 'ru31': return migrate({ ...base, settings: { alphabet: 'ru' }, progress: { ru: tr(31, RU_HIGH) }, milestones: { ...CHAR_MS, tenMin: true } });
    case 'ru32': return migrate({ ...base, settings: { alphabet: 'ru' }, progress: { ru: tr(32, RU_HIGH) }, milestones: { ...CHAR_MS, tenMin: true, full: true } });
    case 'en26': case 'mixed': return migrate({ ...base, settings: { alphabet: 'en' }, progress: { en: tr(26, ACC_HIGH) }, milestones: { ...CHAR_MS, tenMin: true } });
    case 'en26low': return migrate({ ...base, settings: { alphabet: 'en' }, progress: { en: tr(26, ACC_LOW) }, milestones: { ...CHAR_MS, tenMin: true } });
    case 'en20': return migrate({ ...base, settings: { alphabet: 'en' }, progress: { en: tr(20, ACC_HIGH) }, milestones: { ...CHAR_MS, tenMin: true } });
    case 'switch': return migrate({ ...base, settings: { alphabet: 'ru' },
      progress: { ru: { ...tr(10, RU_HIGH), digitsLearned: 0 }, en: tr(26, ACC_HIGH) }, milestones: { ...CHAR_MS, tenMin: true } });
    case 'en10knows': return migrate({ ...base, settings: { alphabet: 'en', knowsAll: true },
      progress: { en: { ...tr(10, ACC_HIGH), digitsLearned: 0 } }, milestones: { first4: true, tenMin: true } });
  }
}

let before = seed(only);
const T = await boot({ url: 'https://example.com/', name: `smoke-latin ${only}`,
  store: { boni_m_state: JSON.stringify(before) } });
const { ok, saved, $, $$, text } = T;
let alpha = before.settings.alphabet;
let total = alpha === 'en' ? 26 : 32;
let learned = before.progress[alpha].learnedCount;
const homeRank = () => $('#screen .rankline')?.textContent.trim();

// ——— Общее для всех: запуск без поздравлений, прогресс на месте, счётчик — из длины курса ———
ok($('#continue'), `${only}: открылась главная`);
ok(!$('#overlay-root .overlay'), `${only}: при запуске нет оверлея-поздравления`);
ok(text().includes(`Освоено: ${learned} из ${total}`), `${only}: на главной «Освоено: ${learned} из ${total}»`);
ok($$('.ticks i').length === total, `${only}: отметок на главной ${total} (${$$('.ticks i').length})`);
ok($$('.ticks i.on').length === Math.min(learned, total), `${only}: закрашено ${learned}`);
let after = saved();
ok(after.progress[alpha].learnedCount === learned && after.progress[alpha].digitsLearned === before.progress[alpha].digitsLearned,
  `${only}: буквы и цифры курса не тронуты`);
ok(JSON.stringify(after.progress[alpha].perChar) === JSON.stringify(before.progress[alpha].perChar), `${only}: статистика знаков не тронута`);
ok(after.streak.longest === before.streak.longest && after.totalSeconds === before.totalSeconds && after.history.length === before.history.length,
  `${only}: серия, время и журнал занятий не тронуты`);

// switch: при запуске курс русский — латинская веха не тронута; выбираем латиницу в настройках.
if (only === 'switch') {
  ok(!saved().milestones.full && saved().profile.points === before.profile.points, 'switch: при запуске (русский курс) вехи и очки как были');
  ok(homeRank() === 'Радист', 'switch: звание по русскому курсу — «Радист»');
  T.click('#gear'); await T.sleep(20);
  T.click('#lang-en'); await T.sleep(20);
  ok(!$('#overlay-root .overlay'), 'switch: выбор латиницы — без оверлея-поздравления');
  ok(saved().milestones.full === true && saved().profile.points === before.profile.points + 10,
    `switch: веха «весь алфавит» засчитана молча при выборе латиницы, очки +10 (${saved().profile.points})`);
  T.click('[data-tab="home"]'); await T.sleep(20);
  ok(text().includes('Освоено: 26 из 26') && $$('.ticks i').length === 26, 'switch: главная после выбора — «26 из 26», 26 отметок');
  ok(homeRank() === 'Мастер ключа', 'switch: звание по латинскому курсу — «Мастер ключа»');
  ok(saved().progress.ru.learnedCount === 10 && saved().progress.en.learnedCount === 26, 'switch: оба курса не тронуты');
  // Дальше — общие проверки «Журнала» и занятия, уже для латинского курса с засчитанной вехой.
  before = saved(); after = saved(); alpha = 'en'; total = 26; learned = 26;
}
const gotFull = only === 'en26' || only === 'en26low';
const keepAll = !gotFull;
if (keepAll) {
  ok(JSON.stringify(after.milestones) === JSON.stringify(before.milestones), `${only}: вехи как были`);
  ok(after.profile.points === before.profile.points, `${only}: очки как были (${after.profile.points})`);
} else {
  ok(after.milestones.full === true, `${only}: веха «Освоен весь алфавит» засчитана при запуске`);
  ok(after.profile.points === before.profile.points + 10, `${only}: очки +10 ровно за одну веху (${before.profile.points} → ${after.profile.points})`);
  const others = { ...after.milestones }; delete others.full;
  ok(JSON.stringify(others) === JSON.stringify(before.milestones), `${only}: остальные вехи как были`);
}

const expectRank = {
  ru31: 'Опытный оператор', ru32: 'Мастер ключа', en26: 'Мастер ключа', en26low: 'Опытный оператор',
  en20: 'Уверенный оператор', en10knows: 'Радист', mixed: 'Опытный оператор', switch: 'Мастер ключа',
}[only];
ok(homeRank() === expectRank, `${only}: звание на главной «${expectRank}» (${homeRank()})`);
if (only === 'en10knows') ok($('#radiogram'), `${only}: «Я уже знаю азбуку» по-прежнему открывает радиограмму`);
if (only === 'mixed') {
  ok(!after.milestones.full, 'mixed: старый gamify вехи за 26 не даёт — как в v30, без падения');
  ok(after.profile.points === before.profile.points, 'mixed: очки как были');
}

// ——— Журнал: «Освоено букв N / total», то же звание, веха отмечена ———
T.click('[data-tab="cabinet"]'); await T.sleep(20);
const row = $$('#screen .list li').find((li) => li.textContent.includes('Освоено букв'));
ok(row && row.textContent.replace(/\s+/g, ' ').includes(`${learned} / ${total}`), `${only}: в «Журнале» «Освоено букв ${learned} / ${total}»`);
ok($('#screen .rankline')?.textContent.trim() === expectRank, `${only}: звание в «Журнале» то же`);
const fullLi = $$('#screen .milestones li').find((li) => li.textContent.includes('Освоен весь алфавит'));
ok(fullLi && fullLi.classList.contains('done') === !!saved().milestones.full, `${only}: веха «Освоен весь алфавит» в «Журнале» — ${saved().milestones.full ? 'получена' : 'не получена'}`);

// ——— Занятие: несколько ответов, ни одной «Новой вехи!» за прошлые заслуги ———
T.click('[data-tab="learn"]'); await T.sleep(30);
let answered = 0;
for (let i = 0; i < 400 && answered < 8; i++) {
  const ov = $('#overlay-root .overlay');
  if (ov && ov.textContent.includes('Новая веха')) ok(false, `${only}: на занятии выпало «${ov.textContent.replace(/\s+/g, ' ').trim()}»`);
  ov?.querySelector('#keep')?.click();
  const next = $('#nextbtn');
  if (next && !next.disabled) { next.click(); await T.sleep(20); continue; }
  const btn = $$('#opts .opt').find((b) => !b.disabled);
  if (!btn) { await T.sleep(30); continue; }
  btn.click(); answered++;
  await T.sleep(30);
}
await T.sleep(800); // дать отработать отложенному «после верного ответа» (600 мс)
{
  const ov = $('#overlay-root .overlay');
  if (ov && ov.textContent.includes('Новая веха')) ok(false, `${only}: после занятия выпало «${ov.textContent.replace(/\s+/g, ' ').trim()}»`);
}
ok(answered >= 5, `${only}: на занятии дано ответов ${answered}`);
ok(true, `${only}: на занятии поздравлений за прошлые заслуги нет`);
const pts = saved().profile.points;
ok(saved().milestones.full === after.milestones.full && pts >= after.profile.points && pts <= after.profile.points + answered,
  `${only}: после занятия вехи те же, очки только за верные ответы (${after.profile.points} → ${pts})`);
T.finish();
