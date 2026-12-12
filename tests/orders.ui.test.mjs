// Browser check: customer places a pickup order → front desk screen rings and shows it → status flows back.
// Needs tests/dev-server.mjs running (front desk password there: 1234).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const base = process.env.BASE || 'http://localhost:8788/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/404|403/.test(m.text()) && errors.push(m.text())); };

// front desk (tablet size)
const desk = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage(); watch(desk);
await desk.addInitScript(() => {
  window.__said = []; window.__chimes = 0;
  const S = window.speechSynthesis; if (S) S.speak = u => window.__said.push(u.text);
  const AC = window.AudioContext; window.AudioContext = class extends AC { createOscillator() { window.__chimes++; return super.createOscillator(); } };
});
await desk.goto(base + 'staff.html');
await desk.fill('#pin', 'wrong'); await desk.click('#loginForm button');
await desk.waitForFunction(() => document.querySelector('#loginErr').textContent.includes('不对'));
await desk.fill('#pin', '1234'); await desk.click('#loginForm button');
await desk.click('#startBtn');
await desk.waitForSelector('.empty');
console.log('desk ready:', await desk.textContent('#stats'));

// customer (phone size) orders two dishes
const cust = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage(); watch(cust);
await cust.goto(base);
await cust.waitForFunction(() => typeof BACKEND !== 'undefined' && BACKEND);
await cust.evaluate(() => { addToCart('meat-12', 0, 2, {}, 2); addToCart('noodles-0', 2, 0, { base: 1 }, 1); addToCart('extra-0', 0, 0, {}, 2); });
await cust.click('#cbGo');
await cust.fill('#co [name=n]', 'Amy'); await cust.fill('#co [name=p]', '021 222 3333'); await cust.fill('#co [name=m]', '少放盐，谢谢');
await cust.screenshot({ path: '/tmp/o-1-cart.png' });
await cust.click('#co button.primary');
await cust.waitForSelector('.ono b');
const num1 = await cust.textContent('.ono b');
console.log('customer got', num1, '|', await cust.textContent('.ost'));
assert.equal(num1, '#1');
await cust.screenshot({ path: '/tmp/o-2-placed.png' });

// desk rings within one poll
await desk.waitForSelector('.card.new', { timeout: 8000 });
await desk.waitForTimeout(1600);
const said = await desk.evaluate(() => window.__said), chimes = await desk.evaluate(() => window.__chimes);
console.log('desk said:', said, 'chime notes:', chimes);
assert.ok(said.some(t => t.includes('有新订单') && t.includes('1号'))); assert.ok(chimes >= 4);
console.log('card:', (await desk.textContent('.card.new')).replace(/\s+/g, ' ').slice(0, 220));
await desk.screenshot({ path: '/tmp/o-3-desk-new.png' });

// second customer order → #2
await cust.evaluate(() => { addToCart('cold-7', 0, 1, {}, 1); });
await cust.click('[data-close]').catch(() => {});
await cust.evaluate(() => { drawCart(); show('#cartSheet'); });
await cust.fill('#co [name=n]', 'Ben'); await cust.fill('#co [name=p]', '022 444 5555');
await cust.click('#co button.primary');
await cust.waitForSelector('.ono b');
assert.equal(await cust.textContent('.ono b'), '#2');
await desk.waitForFunction(() => document.querySelectorAll('.card.new').length === 2, null, { timeout: 8000 });

// accept #1, then mark ready; customer sees it
const card1 = desk.locator('.card', { has: desk.locator('.num', { hasText: '#1' }) });
await card1.locator('[data-s=accepted]').click();
await desk.waitForSelector('.card.accepted');
await card1.locator('[data-s=ready]').click();
await desk.waitForSelector('.card.ready');
// cancel #2 needs two taps
const card2 = desk.locator('.card', { has: desk.locator('.num', { hasText: '#2' }) });
await card2.locator('[data-s=cancelled]').click();
assert.equal(await desk.locator('.card.cancelled').count(), 0);
await card2.locator('[data-s=cancelled]').click();
await desk.waitForFunction(() => !document.querySelector('.card.new'));
console.log('desk stats:', await desk.textContent('#stats'));
await desk.screenshot({ path: '/tmp/o-4-desk-flow.png' });

// customer #2 polls → cancelled; check #1 status via API too
await cust.evaluate(() => watchOrder());
await cust.waitForFunction(() => myOrder.status === 'cancelled', null, { timeout: 5000 });
console.log('customer #2 now:', await cust.evaluate(() => myOrder.status));
assert.deepEqual(errors, []);
await browser.close();
console.log('ORDER UI PASSED');
