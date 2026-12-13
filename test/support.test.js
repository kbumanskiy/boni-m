// Внешние адреса и проверка письма обратной связи.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  externalUrl, donateUrl, feedbackUrl, validateFeedback,
  DONATE_URL, FEEDBACK_URL, MESSAGE_MAX, CONTACT_MAX,
} from '../app/js/support.js';

test('пустой адрес не даёт ссылки — блок не должен появиться', () => {
  assert.equal(externalUrl(''), null);
  assert.equal(externalUrl('   '), null);
  assert.equal(externalUrl(null), null);
  assert.equal(externalUrl(undefined), null);
});

test('http отвергается: страница открыта по https, и такой запрос браузер заблокирует', () => {
  assert.equal(externalUrl('http://example.org/feedback'), null);
});

test('опасные схемы отвергаются', () => {
  assert.equal(externalUrl('javascript:alert(1)'), null);
  assert.equal(externalUrl('data:text/html,<script>'), null);
  assert.equal(externalUrl('//example.org'), null);
});

test('нормальный https-адрес принимается и обрезается по краям', () => {
  assert.equal(externalUrl('  https://boosty.to/morse73  '), 'https://boosty.to/morse73');
});

test('адрес с пробелом внутри отвергается — это не адрес, а склейка', () => {
  assert.equal(externalUrl('https://example.org/a b'), null);
});

// Настроенные адреса обязаны быть годными. Правило важнее текущего значения:
// пустой адрес прячет блок, заполненный — обязан пройти проверку, иначе блока
// не будет там, где его ждут, и никто этого не заметит.
test('заданный адрес доната годен, незаданный прячет блок', () => {
  if (DONATE_URL === '') {
    assert.equal(donateUrl(), null, 'пустой адрес не должен давать ссылку');
  } else {
    assert.equal(donateUrl(), DONATE_URL, 'заданный адрес обязан пройти проверку');
    assert.match(DONATE_URL, /^https:\/\//, 'только https: иначе браузер заблокирует переход');
  }
});

test('то же правило для адреса обратной связи', () => {
  if (FEEDBACK_URL === '') {
    assert.equal(feedbackUrl(), null);
  } else {
    assert.equal(feedbackUrl(), FEEDBACK_URL);
    assert.match(FEEDBACK_URL, /^https:\/\//);
  }
});

test('письмо без текста не отправляется', () => {
  const r = validateFeedback({ message: '   ' });
  assert.equal(r.ok, false);
  assert.match(r.error, /пустое/);
});

test('текст письма обрезается по краям и доходит целым', () => {
  const r = validateFeedback({ message: '  здравствуйте, Боня  ', contact: ' @kostya ' });
  assert.equal(r.ok, true);
  assert.equal(r.message, 'здравствуйте, Боня');
  assert.equal(r.contact, '@kostya');
});

test('контакт необязателен', () => {
  const r = validateFeedback({ message: 'спасибо!' });
  assert.equal(r.ok, true);
  assert.equal(r.contact, '');
});

test('слишком длинное письмо отклоняется с понятным текстом', () => {
  const r = validateFeedback({ message: 'а'.repeat(MESSAGE_MAX + 1) });
  assert.equal(r.ok, false);
  assert.match(r.error, new RegExp(String(MESSAGE_MAX)));
});

test('письмо ровно по пределу принимается', () => {
  assert.equal(validateFeedback({ message: 'а'.repeat(MESSAGE_MAX) }).ok, true);
});

test('слишком длинный контакт отклоняется', () => {
  const r = validateFeedback({ message: 'привет', contact: 'к'.repeat(CONTACT_MAX + 1) });
  assert.equal(r.ok, false);
});

test('вызов без аргументов вообще не роняет проверку', () => {
  assert.equal(validateFeedback().ok, false);
});

// ——— «Как пользоваться» (ТЗ-длинные-радиограммы.md, 2.11, 4.5) ———
// Пока страницы инструкции на сайте нет, адрес пуст — и карточки в настройках нет вовсе.
test('адрес инструкции: пустой прячет карточку, заданный — https и на morse73.ru', async () => {
  const { GUIDE_URL, guideUrl } = await import('../app/js/support.js');
  assert.equal(guideUrl(''), null);
  assert.equal(guideUrl('http://morse73.ru/instrukciya/'), null);
  if (GUIDE_URL === '') {
    assert.equal(guideUrl(), null);
  } else {
    assert.equal(guideUrl(), GUIDE_URL, 'заданный адрес обязан пройти проверку');
    assert.match(GUIDE_URL, /^https:\/\//);
    // Защита от вставки не того адреса: инструкция живёт на сайте проекта.
    assert.equal(new URL(GUIDE_URL).hostname, 'morse73.ru');
  }
});

test('форма обратной связи без поля имени (13.12.2026)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app/app.js', import.meta.url), 'utf8');
  assert.ok(src.includes('id="fb-msg"') && src.includes('id="fb-who"'));
  assert.ok(!src.includes('fb-name'), 'поля имени в форме быть не должно');
  assert.ok(!/body: JSON\.stringify\(\{[^}]*\bname\b/.test(src), 'имя не отправляется');
});
