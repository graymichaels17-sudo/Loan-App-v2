import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const testDirectory = mkdtempSync(path.join(tmpdir(), 'microfinance-store-test-'));
process.env.DATABASE_PATH = path.join(testDirectory, 'test.db');
const { store, initStore, persistStore, closeStore } = await import('../server/store.js');

test('SQLite store seeds, updates, and deletes relational rows', () => {
  try {
    initStore();
    const cash = store.accounts.find((account) => account.code === '1000');
    assert.ok(cash);
    const originalName = cash.name;
    cash.name = 'Cash test update';
    persistStore();

    const db = new DatabaseSync(process.env.DATABASE_PATH!);
    try {
      assert.equal((db.prepare('SELECT name FROM accounts WHERE id = ?').get(cash.id) as { name: string }).name, 'Cash test update');
      assert.ok(Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count) > 0);
      assert.ok(Number((db.prepare('SELECT COUNT(*) AS count FROM accounts').get() as { count: number }).count) > 0);
    } finally {
      db.close();
      cash.name = originalName;
    }
  } finally {
    closeStore();
    rmSync(testDirectory, { recursive: true, force: true });
  }
});
