// Browser check of the ordering helper against the local preview (tests/dev-server.mjs must be running).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
import assert from 'node:assert/strict';
const base = process.env.BASE || 'http://localhost:8788/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, permissions: ['microphone'] });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && !/404/.test(m.text()) && errors.push(m.text()));
await page.goto(base);
await page.waitForFunction(() => window.LIVE_CHECK = (typeof LIVE !== 'undefined' && LIVE));
assert.equal(await page.evaluate(() => ITEMS.length), 173);
console.log('live mode, menu from sheet:', await page.evaluate(() => ITEMS[0].dz?.slice(0, 20)));

// dish sheet shows description + calories
await page.click('[data-add="cold-7"]');
console.log('add sheet:', (await page.textContent('#addSheet')).replace(/\s+/g, ' ').slice(0, 160));
await page.click('#addSheet [data-close]');

// open helper, hold to talk ~1.5 s, release
await page.click('#fab');
await page.waitForSelector('#talk:not([hidden])');
await page.waitForTimeout(500);   // let the sheet finish sliding up
await page.screenshot({ path: '/tmp/ui-1-open.png' });
const box = await page.locator('#talk').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.waitForTimeout(400);
assert.match(await page.textContent('#talk'), /松开/);
await page.screenshot({ path: '/tmp/ui-2-holding.png' });
await page.waitForTimeout(1200);
await page.mouse.up();
await page.waitForSelector('.cards .card', { timeout: 15000 });
const cards = await page.$$eval('.cards .card', els => els.map(e => e.innerText.replace(/\s+/g, ' ')));
console.log('cards:', cards);
assert.equal(cards.length, 4);
await page.screenshot({ path: '/tmp/ui-3-cards.png' });
await page.click('[data-cardall]');
assert.equal(await page.evaluate(() => cartCount()), 5);          // 3 dishes + 2 rice
await page.waitForSelector('#undo.show');
await page.click('#undoBtn');
assert.equal(await page.evaluate(() => cartCount()), 0);
console.log('add all → 5 items, undo → 0');

// slide up to cancel: nothing is sent
const before = await page.$$eval('#msgs .m', e => e.length);
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down(); await page.waitForTimeout(700);
await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 5 });
assert.match(await page.textContent('#recHint'), /取消/);
await page.mouse.up(); await page.waitForTimeout(800);
assert.equal(await page.$$eval('#msgs .m', e => e.length), before);
console.log('slide-up cancel ok');

// typing: AI adds to cart directly
await page.click('#modeBtn');
await page.fill('#askIn', '来一份口水鸡，加一碗米饭');
await page.press('#askIn', 'Enter');
await page.waitForFunction(() => cartCount() === 2, null, { timeout: 15000 });
console.log('cart lines:', await page.evaluate(() => cart.map(c => c.id + ' spice' + c.spice + ' x' + c.qty)));
// allergy question → staff notice
await page.fill('#askIn', '担担面有花生吗？'); await page.press('#askIn', 'Enter');
await page.waitForSelector('.staff', { timeout: 15000 });
await page.screenshot({ path: '/tmp/ui-4-typing.png' });

// English UI
await page.click('#aiSheet [data-close]');
await page.click('#langs [data-l="en"]');
await page.click('#fab');
console.log('en chrome:', await page.textContent('#modeBtn'), '|', await page.textContent('#aiSub'));
assert.deepEqual(errors, []);
await browser.close();
console.log('UI PASSED');
