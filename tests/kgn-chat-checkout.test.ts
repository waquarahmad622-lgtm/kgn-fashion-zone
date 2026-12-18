import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkoutKey, confirmationCode, phoneNumber, pricedSelection, selectionFrom, signingKey, signQuote, verifyQuote } from '../supabase/functions/kgn-chat-checkout/checkout.ts';

const baseProduct = { id: 'test', name_hi: null, name_en: 'Example', unit: 'piece', pack_options: [3, 6], stock_qty: 100 };

test('the four designs offer the same 17 size, bundle and piece combinations as the app', () => {
  const sizesBySku = { 'KGN-001': ['16-18'], 'KGN-003': ['20-30', '32-34'], KGN002: ['16-18', '20-24'], KGN004: ['20-30', '32-34'] };
  let valid = 0;
  for (const [sku, sizes] of Object.entries(sizesBySku)) {
    const product = { ...baseProduct, size_options: sizes, size_rates: Object.fromEntries(sizes.map(size => [size, 123.45])) };
    for (const size of sizes) {
      for (const pack of [3, 6]) {
        for (const pieces of [3, 6]) {
          const selection = selectionFrom(`${sku}_${size}_${pack}_${pieces}`, '2 272175')!;
          const actual = pricedSelection(product, selection);
          const supported = size === '20-30' ? pack === 6 && pieces === 6 : pieces <= pack;
          assert.equal(Boolean(actual), supported, `${sku} ${size} ${pack} ${pieces}`);
          if (actual) {
            valid++;
            assert.deepEqual(actual, { ratePaise: 12345, quantity: pieces * 2, subtotal: 12345 * pieces * 2 });
          }
        }
      }
    }
  }
  assert.equal(valid, 17);
});

test('declines unknown stock, excess quantity, unlisted sizes and fractional prices', () => {
  const selection = selectionFrom('KGN004_20-30_6_6', '2 272175')!;
  const product = { ...baseProduct, size_options: ['20-30'], size_rates: { '20-30': 123.45 } };
  assert.equal(pricedSelection({ ...product, stock_qty: null }, selection), undefined);
  assert.equal(pricedSelection({ ...product, stock_qty: 11 }, selection), undefined);
  assert.equal(pricedSelection({ ...product, size_options: [] }, selection), undefined);
  assert.equal(pricedSelection({ ...product, size_rates: { '20-30': 123.456 } }, selection), undefined);
  assert.equal(selectionFrom('KGN004_20-30_6_6', '0 272175'), undefined);
  assert.equal(selectionFrom('KGN004_20-30_6_6', '1 invalid'), undefined);
  assert.equal(phoneNumber('917000000001'), '7000000001');
  assert.equal(phoneNumber('7000000001'), undefined);
});

test('quotes bind the amount, approved shop, address, policy and expiry, and retries reuse a checkout key', async () => {
  const key = await signingKey('example-test-key-for-signed-quote');
  const selection = selectionFrom('KGN004_20-30_6_6', '2 272175')!;
  const shopper = 'approved-shop:7000000001:address-hash';
  const policy = 'order-policy';
  const now = 1000;
  const token = await signQuote(key, shopper, policy, selection, 148140, now);
  assert.match(confirmationCode(token), /^[A-F0-9]{6}$/);
  assert.ok(token.length < 255);
  const confirmed = await verifyQuote(key, shopper, policy, token, now + 300);
  assert.equal(confirmed?.subtotal, 148140);
  assert.equal(confirmed?.pin, '272175');
  assert.equal(await verifyQuote(key, shopper + '-changed', policy, token, now), undefined);
  assert.equal(await verifyQuote(key, shopper, policy + '-updated', token, now), undefined);
  assert.equal(await verifyQuote(key, shopper, policy, token, now + 601), undefined);
  assert.equal(await verifyQuote(key, shopper, policy, (token[0] === 'A' ? 'B' : 'A') + token.slice(1), now), undefined);
  assert.equal(await checkoutKey(key, shopper, confirmed!), await checkoutKey(key, shopper, confirmed!));
  const second = await verifyQuote(key, shopper, policy, await signQuote(key, shopper, policy, selection, 148140, now), now);
  assert.notEqual(await checkoutKey(key, shopper, confirmed!), await checkoutKey(key, shopper, second!));
});
