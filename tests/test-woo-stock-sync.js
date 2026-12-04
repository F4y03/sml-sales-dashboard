// SML -> Woo stock sync: match by code (case-insensitive), NULL skipped, negative -> 0, unmanaged untouched, batch writes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareStock, planStockSync, runStockSync } from '../src/services/wooStockSync.js';

const sml = new Map([['A1', 5], ['B2', -3], ['C3', null], ['D4', 7], ['E5', 2.9], ['F6', 4]]);
const products = [
  { id: 1, sku: 'a1', status: 'publish', manage_stock: true, stock_quantity: 1 },
  { id: 2, sku: 'B2', status: 'publish', manage_stock: true, stock_quantity: 4 },
  { id: 3, sku: 'C3', status: 'publish', manage_stock: true, stock_quantity: 9 },
  { id: 4, sku: 'D4', status: 'publish', manage_stock: false, stock_quantity: null },
  { id: 5, sku: 'E5', status: 'draft', manage_stock: true, stock_quantity: 0 },
  { id: 6, sku: 'F6', status: 'publish', manage_stock: true, stock_quantity: 4 },
  { id: 7, sku: 'ZZ', status: 'publish', manage_stock: true, stock_quantity: 1 },
  { id: 8, sku: '', status: 'publish', manage_stock: true, stock_quantity: 1 },
];

test('plan follows the agreed rules', () => {
  const p = planStockSync(products, sml);
  assert.deepEqual(p.updates.map(u => [u.id, u.to]), [[1, 5], [2, 0], [5, 2]]);
  assert.deepEqual(p.unknown, ['C3']);
  assert.deepEqual(p.unmanaged, ['D4']);
  assert.deepEqual(p.noMatch, ['ZZ']);
  assert.equal(p.counts.same, 1);
});

test('run writes only the planned stock fields, and dry run writes nothing', async () => {
  const calls = [];
  const woo = {
    configured: () => true,
    wc: async (path, opts = {}) => {
      calls.push({ path, opts });
      if (path === 'products') return { data: opts.query.page === 1 ? products : [], totalPages: 1 };
      return { data: { update: opts.body.update.map(u => ({ id: u.id })) } };
    },
  };
  const pool = { query: async () => ({ rows: [...sml].map(([code, qty]) => ({ code, qty })) }) };
  const quiet = { log() {} };
  const dry = await runStockSync({ pool, woo, dryRun: true, log: quiet });
  assert.equal(dry.written, 0);
  assert.equal(calls.filter(c => c.path === 'products/batch').length, 0);
  const real = await runStockSync({ pool, woo, log: quiet });
  const batch = calls.find(c => c.path === 'products/batch');
  assert.deepEqual(batch.opts.body.update, [{ id: 1, stock_quantity: 5 }, { id: 2, stock_quantity: 0 }, { id: 5, stock_quantity: 2 }]);
  assert.equal(real.written, 3);
});

test('compareStock labels every web product for the check page and agrees with the plan', () => {
  const rows = compareStock([...products, { id: 9, sku: 'ZZ', status: 'publish', manage_stock: true, stock_quantity: 1 }], sml);
  const by = Object.fromEntries(rows.map(r => [r.sku, r]));
  assert.equal(by.a1.state, 'differ'); assert.equal(by.a1.target, 5);
  assert.equal(by.B2.state, 'differ'); assert.equal(by.B2.target, 0);
  assert.equal(by.C3.state, 'unknown'); assert.equal(by.C3.sml, null);
  assert.equal(by.D4.state, 'unmanaged'); assert.equal(by.D4.web, null);
  assert.equal(by.ZZ.state, 'nomatch');
  assert.equal(rows.filter(r => r.state === 'differ').length, planStockSync(products, sml).updates.length);
});