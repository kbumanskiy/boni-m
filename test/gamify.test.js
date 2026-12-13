// Тесты геймификации (ТЗ §8, §7.2, §9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../app/js/state.js';
import {
  rankFor, updateStreak, callsignDrillAvailable, checkMilestones,
  recordSession, awardCorrect, addActiveTime, avgAccuracy, formatDate,
} from '../app/js/gamify.js';

test('§8: ранги по числу освоенных букв', () => {
  // Ни одно звание не должно звучать снисходительно для человека 73 лет с позывным.
  for (const n of [0, 4, 10, 18, 26, 32]) {
    assert.ok(!/юн|молод|новичок|начинающ/i.test(rankFor(n, 1)), `звание «${rankFor(n, 1)}» звучит покровительственно`);
  }
  assert.equal(rankFor(0, 1), 'Первый сигнал');
  assert.equal(rankFor(4, 1), 'Стажёр эфира');
  assert.equal(rankFor(10, 1), 'Радист');
  assert.equal(rankFor(18, 1), 'Уверенный оператор');
  assert.equal(rankFor(26, 1), 'Опытный оператор');
  assert.equal(rankFor(32, 0.95), 'Мастер ключа');
  assert.equal(rankFor(32, 0.80), 'Опытный оператор', 'без 90% точности не Мастер');
});

test('§8: «Мастер ключа» — от длины курса (латиница 26 букв, письмо 13.12.2026)', () => {
  assert.equal(rankFor(26, 0.95, 26), 'Мастер ключа', 'латиница: все 26 букв и 90% — Мастер');
  assert.equal(rankFor(26, 0.80, 26), 'Опытный оператор', 'латиница: без 90% точности не Мастер');
  assert.equal(rankFor(25, 0.95, 26), 'Уверенный оператор', 'латиница: 25 букв — не Мастер');
  assert.equal(rankFor(26, 0.95, 32), 'Опытный оператор', 'русский: 26 из 32 — как раньше');
  assert.equal(rankFor(26, 0.95), 'Опытный оператор', 'без третьего аргумента — прежние 32');
  assert.equal(rankFor(32, 0.95, 32), 'Мастер ключа');
});

test('§8: веха «Освоен весь алфавит» — от длины курса; русский без изменений', () => {
  const en = (n) => { const st = defaultState(); st.settings.alphabet = 'en'; st.progress.en.learnedCount = n; return st; };
  assert.ok(checkMilestones(en(26), { triggers: ['chars'] }).includes('full'), 'латиница 26 — весь алфавит');
  assert.ok(!checkMilestones(en(25), { triggers: ['chars'] }).includes('full'), 'латиница 25 — ещё нет');
  // Веха половины не сдвигается для латиницы: 13–15 букв её по-прежнему не дают.
  assert.ok(!checkMilestones(en(15), { triggers: ['chars'] }).includes('half'), 'латиница 15 — половины ещё нет (порог 16)');
  const ru = (n) => { const st = defaultState(); st.progress.ru.learnedCount = n; return st; };
  assert.ok(!checkMilestones(ru(26), { triggers: ['chars'] }).includes('full'), 'русский 26 — не весь алфавит');
  assert.ok(!checkMilestones(ru(31), { triggers: ['chars'] }).includes('full'), 'русский 31 — не весь алфавит');
  assert.ok(checkMilestones(ru(32), { triggers: ['chars'] }).includes('full'), 'русский 32 — весь алфавит');
});

test('§8: серия дней растёт на следующий день, держится в тот же день', () => {
  let s = { current: 0, longest: 0, lastActiveDate: null };
  s = updateStreak(s, '2026-06-13');
  assert.deepEqual([s.current, s.longest, s.lastActiveDate], [1, 1, '2026-06-13']);
  s = updateStreak(s, '2026-06-13'); // тот же день
  assert.equal(s.current, 1);
  s = updateStreak(s, '2026-06-14'); // следующий день
  assert.equal(s.current, 2);
  assert.equal(s.longest, 2);
});

test('§8: пропуск дня сбрасывает серию без наказания, лучшая сохраняется', () => {
  let s = { current: 5, longest: 5, lastActiveDate: '2026-06-10' };
  s = updateStreak(s, '2026-06-13'); // пропущено 2 дня
  assert.equal(s.current, 1, 'серия сброшена на 1');
  assert.equal(s.longest, 5, 'лучшая серия сохранена');
});

test('§9: упражнение с позывным «Boney M» открыто после освоения Б,О,Н,Е,Ы,М', () => {
  const t = defaultState().progress.ru;
  t.learnedCount = 20; // Ы ещё не открыт (Ы на 21-й позиции)
  assert.equal(callsignDrillAvailable(t, 'ru', 'Boney M'), false);
  t.learnedCount = 21; // Ы открыт → все коды позывного освоены
  assert.equal(callsignDrillAvailable(t, 'ru', 'Boney M'), true);
});

// 18 августа 2026: позывной берётся из профиля. Сравнение идёт по кодам — иначе
// латинский позывной на русском курсе не открылся бы никогда, хотя коды те же.
test('§9: позывной берётся настоящий, а латиница на русском курсе считается по кодам', () => {
  const t = defaultState().progress.ru;
  t.learnedCount = 33; // весь русский алфавит
  t.digitsLearned = 10;
  assert.equal(callsignDrillAvailable(t, 'ru', 'RA9FLC'), true, 'русский курс, латинский позывной');
  assert.equal(callsignDrillAvailable(t, 'ru', 'ra9flc'), true, 'регистр не важен');
  const half = defaultState().progress.ru;
  half.learnedCount = 5; // Е,Т,И,М,А — цифр нет вовсе
  assert.equal(callsignDrillAvailable(half, 'ru', 'RA9FLC'), false, 'цифра 9 ещё не освоена');
  assert.equal(callsignDrillAvailable(half, 'ru', ''), false, 'пустой позывной ничего не открывает');
});

test('§8: вехи начисляются один раз и дают +10 очков', () => {
  const st = defaultState();
  st.progress.ru.learnedCount = 4;
  let newly = checkMilestones(st);
  assert.ok(newly.includes('first4'));
  assert.equal(st.profile.points, 10);
  // повторно — не начисляется
  newly = checkMilestones(st);
  assert.equal(newly.length, 0);
  assert.equal(st.profile.points, 10);
});

test('§8: вехи половины/полного алфавита, цифр, времени, позывного', () => {
  const st = defaultState();
  st.progress.ru.learnedCount = 16;
  st.progress.ru.digitsLearned = 10;
  st.totalSeconds = 600;
  const newly = checkMilestones(st, { callsignReceived: true });
  assert.ok(newly.includes('half'));
  assert.ok(newly.includes('allDigits'));
  assert.ok(newly.includes('tenMin'));
  assert.ok(newly.includes('callsign'));
  assert.ok(newly.includes('first4')); // learnedCount=16 тоже проходит порог 4
  assert.equal(st.profile.points, 50); // first4, half, allDigits, tenMin, callsign = 5 * 10
});

// ——— Точность событий. Жалоба: «не угадал букву, а он говорит про новый уровень». ———

test('во время викторины проверяются только вехи за знаки — время не выстреливает не вовремя', () => {
  const st = defaultState();
  st.progress.ru.learnedCount = 4;
  st.totalSeconds = 700; // порог «10 минут в эфире» уже пройден прошлыми занятиями
  const newly = checkMilestones(st, { triggers: ['chars'] });
  assert.ok(newly.includes('first4'), 'веха за знаки выдаётся');
  assert.ok(!newly.includes('tenMin'), 'веха за время НЕ выдаётся посреди викторины');
  // При завершении занятия — выдаётся.
  const atExit = checkMilestones(st);
  assert.ok(atExit.includes('tenMin'), 'веха за время выдаётся при завершении занятия');
});

test('веха позывного не выдаётся при проверке только знаковых вех', () => {
  const st = defaultState();
  st.progress.ru.learnedCount = 21;
  const newly = checkMilestones(st, { triggers: ['chars'], callsignReceived: true });
  assert.ok(!newly.includes('callsign'), 'событийная веха ждёт своего момента');
});

test('§7.2: сессия <15 ответов не засчитывается; >=15 — пишет журнал и серию', () => {
  const st = defaultState();
  assert.equal(recordSession(st, { answers: 14, accuracyPct: 90, todayStr: '2026-06-13' }), false);
  assert.equal(st.history.length, 0);
  assert.equal(recordSession(st, { answers: 20, accuracyPct: 88, todayStr: '2026-06-13' }), true);
  assert.equal(st.history.length, 1);
  assert.equal(st.streak.current, 1);
  assert.deepEqual(st.history[0], { date: '2026-06-13', answers: 20, accuracyPct: 88 });
});

test('очки: +1 за верный ответ; время копится; средняя точность считается', () => {
  const st = defaultState();
  awardCorrect(st); awardCorrect(st);
  assert.equal(st.profile.points, 2);
  addActiveTime(st, 30); addActiveTime(st, 15);
  assert.equal(st.totalSeconds, 45);
  st.progress.ru.perChar = { 'Е': { correct: 9, total: 10 }, 'Т': { correct: 8, total: 10 } };
  assert.ok(Math.abs(avgAccuracy(st.progress.ru) - 0.85) < 1e-9);
});

test('дата в журнале читается по-человечески, год — только если не текущий', () => {
  assert.equal(formatDate('2026-07-30', '2026-07-30'), '30 июля');
  assert.equal(formatDate('2026-01-05', '2026-07-30'), '5 января');
  assert.equal(formatDate('2025-12-31', '2026-07-30'), '31 декабря 2025');
  // Битые значения не должны ломать экран.
  assert.equal(formatDate('', '2026-07-30'), '');
  assert.equal(formatDate('не дата', '2026-07-30'), 'не дата');
  assert.equal(formatDate('2026-13-01', '2026-07-30'), '2026-13-01', 'несуществующий месяц отдаём как есть');
});
