// Дымовой тест «Ключ → Тренировка»: подпись «буква/цифра» под заданием и в итоговой строке
// (H21, 13.12.2026). Подписывается только то, что покрывает glyphKind (сейчас пара З и 3);
// ноль показывается как Ø и подписи не требует (решение 18.08.2026).
// Запуск: node test/smoke-key.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { migrate } from '../app/js/state.js';
import { makeFakeAudio } from './fake-audio.mjs';

const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const { window } = new JSDOM(html, { url: 'https://example.com/', pretendToBeVisual: true });
const { document } = window;
window.localStorage.setItem('boni_m_state', JSON.stringify(migrate({
  profile: { name: 'Радист', callsign: '', points: 0 },
  progress: { ru: { learnedCount: 33, digitsLearned: 10 } },
  milestones: { first4: true },
})));
const errors = [];
window.addEventListener('error', (e) => errors.push(e.error || e.message));
const setGlobal = (k, v) => { try { global[k] = v; } catch {} };
setGlobal('window', window); setGlobal('document', document);
setGlobal('location', window.location); setGlobal('localStorage', window.localStorage);
setGlobal('Event', window.Event);
global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.cancelAnimationFrame = global.cancelAnimationFrame;
window.confirm = () => true; window.alert = () => {}; window.scrollTo = () => {};
window.AudioContext = makeFakeAudio().AudioContext;
global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

await import('../app/app.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(20);
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓', m); };
document.querySelector('[data-tab="key"]').click();
await sleep(20);

const shown = () => ({
  ch: document.querySelector('.taskchar')?.textContent.trim(),
  kind: document.querySelector('.card.task .kind')?.textContent.trim() || '',
});
const seen = {};
for (let i = 0; i < 800 && !(seen.З && seen['3'] && seen.Ø && seen.О && seen.other !== undefined); i++) {
  const { ch, kind } = shown();
  if (['З', '3', 'Ø', 'О'].includes(ch)) seen[ch] = kind;
  else { seen.other = kind; if (kind) seen.bad = ch; }
  document.querySelector('#newtarget').click();
}
ok(seen.З === 'буква', `ключ: под заданием «З» подпись «буква» (${seen.З})`);
ok(seen['3'] === 'цифра', `ключ: под заданием «3» подпись «цифра» (${seen['3']})`);
ok(seen.Ø === '' && seen.О === '', 'ключ: «Ø» и «О» без подписи (развело начертание)');
ok(seen.other === '' && !seen.bad, 'ключ: у остальных знаков подписи нет');

// Итоговая строка: отстукиваем «Е» (одна точка) — при задании З/3 строка называет оба знака.
async function tap() {
  const pad = document.querySelector('#pad');
  pad.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true })); await sleep(40);
  pad.dispatchEvent(new window.Event('pointerup', { bubbles: true, cancelable: true })); await sleep(900);
}
for (let i = 0; i < 800 && shown().ch !== 'З'; i++) document.querySelector('#newtarget').click();
await tap();
const v = document.querySelector('#keychar .verdict')?.textContent.replace(/\s+/g, ' ') || '';
ok(v.includes('нужно «З» (буква)'), `ключ: итог «${v}» называет задание с подписью`);
ok(errors.length === 0, 'ключ: без ошибок ' + errors.map(String).join('|'));
console.log(`\nДымовой тест «Ключ» пройден: ${pass} проверок`);
process.exit(0);
