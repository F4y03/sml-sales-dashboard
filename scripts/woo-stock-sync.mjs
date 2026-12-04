// Manual run: node --env-file=.env scripts/woo-stock-sync.mjs [--write]
// Without --write it only prints what would change (dry run).
import pg from 'pg';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createWooClient } from '../src/services/wooCommerceApi.js';
import { runStockSync } from '../src/services/wooStockSync.js';

const write = process.argv.includes('--write');
const pool = new pg.Pool({ max: 2, connectionTimeoutMillis: 10000, options: '-c default_transaction_read_only=on' });
try {
  const result = await runStockSync({ pool, woo: createWooClient(process.env), dryRun: !write });
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/woo-stock-sync-last.json', JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ ...result, changes: result.changes.slice(0, 15) }, null, 1));
} finally { await pool.end(); }
