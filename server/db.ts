import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import type { DataStore, SessionRecord } from './store.js';

const require = createRequire(import.meta.url);

export const DB_DIR = path.resolve(process.cwd(), 'data');
export const DB_PATH = path.join(DB_DIR, 'microfinance.db');
export const BACKUP_DIR = path.join(DB_DIR, 'backups');
export const JOURNAL_EVIDENCE_DIR = path.join(DB_DIR, 'journal-evidence');

const KV_KEYS = ['company_details', 'payroll_settings', 'accounting_settings', 'counters'] as const;
const TRANSIENT_KEYS = new Set(['sessions', 'borrower_sessions', 'login_attempts', 'recovery_attempts', ...KV_KEYS]);

interface SqliteAdapter {
  kind: 'node:sqlite' | 'sql.js';
  exec(sql: string): void;
  all(sql: string): Array<Record<string, any>>;
  run(sql: string, params?: any[]): void;
  flush?(): void;
}

let adapter: SqliteAdapter | null = null;
let initPromise: Promise<void> | null = null;

function ensureDir() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
}

function initNodeSqliteSync(): SqliteAdapter | null {
  try {
    const mod = require('node:sqlite');
    if (!mod || !mod.DatabaseSync) return null;
    ensureDir();
    const db = new mod.DatabaseSync(DB_PATH);
    db.exec('PRAGMA journal_mode = DELETE;');
    db.exec('PRAGMA synchronous = FULL;');
    return {
      kind: 'node:sqlite',
      exec: (sql: string) => db.exec(sql),
      all: (sql: string) => db.prepare(sql).all() as Array<Record<string, any>>,
      run: (sql: string, params: any[] = []) => {
        db.prepare(sql).run(...params);
      },
    };
  } catch {
    return null;
  }
}

async function initSqlJsAsync(): Promise<SqliteAdapter | null> {
  try {
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs();
    ensureDir();
    let db: any = null;
    if (fs.existsSync(DB_PATH)) {
      const fileBuf = Buffer.from(fs.readFileSync(DB_PATH));
      // Normalize WAL version bytes (offset 18-19) so sql.js can open WAL-flagged files
      if (fileBuf.length >= 20 && (fileBuf[18] === 2 || fileBuf[19] === 2)) {
        fileBuf[18] = 1;
        fileBuf[19] = 1;
      }
      try {
        db = new SQL.Database(fileBuf);
        db.run('PRAGMA schema_version;');
      } catch (err) {
        const backupPath = `${DB_PATH}.corrupt.${Date.now()}`;
        try {
          fs.copyFileSync(DB_PATH, backupPath);
        } catch {
          // ignore backup error
        }
        console.warn(`[db] Existing database was unreadable (${err instanceof Error ? err.message : err}); backed up to ${backupPath} and starting fresh.`);
        db = new SQL.Database();
      }
    } else {
      db = new SQL.Database();
    }
    return {
      kind: 'sql.js',
      exec: (sql: string) => db.run(sql),
      all: (sql: string) => {
        const stmt = db.prepare(sql);
        const rows: Array<Record<string, any>> = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        return rows;
      },
      run: (sql: string, params: any[] = []) => {
        db.run(sql, params);
      },
      flush: () => {
        const data = db.export();
        const tmpPath = `${DB_PATH}.tmp`;
        fs.writeFileSync(tmpPath, Buffer.from(data));
        fs.renameSync(tmpPath, DB_PATH);
      },
    };
  } catch {
    return null;
  }
}

function ensureSchema(db: SqliteAdapter) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL,
      id INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    );
    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export async function initDatabase(): Promise<'node:sqlite' | 'sql.js' | 'memory'> {
  if (adapter) return adapter.kind;
  if (!initPromise) {
    initPromise = (async () => {
      adapter = initNodeSqliteSync();
      if (!adapter) {
        adapter = await initSqlJsAsync();
      }
      if (adapter) {
        ensureSchema(adapter);
      } else {
        console.warn('[db] Neither node:sqlite nor sql.js available; running in-memory only.');
      }
    })();
  }
  await initPromise;
  return adapter ? adapter.kind : 'memory';
}

export function initDatabaseSync(): boolean {
  if (adapter) return true;
  adapter = initNodeSqliteSync();
  if (adapter) {
    ensureSchema(adapter);
    return true;
  }
  return false;
}

export function getDbEngine(): string {
  return adapter ? adapter.kind : 'memory';
}

function loadFromRelationalTables(db: SqliteAdapter, target: DataStore): boolean {
  const tables = db
    .all("SELECT name FROM sqlite_master WHERE type='table'")
    .map((r) => String(r.name));
  const tableSet = new Set(tables);
  if (!tableSet.has('accounts') && !tableSet.has('loans') && !tableSet.has('clients')) {
    return false;
  }

  let loadedAny = false;
  for (const key of Object.keys(target)) {
    if (TRANSIENT_KEYS.has(key)) continue;
    if (!Array.isArray((target as any)[key]) || !tableSet.has(key)) continue;
    const rows = db.all(`SELECT * FROM "${key}"`);
    (target as any)[key] = rows;
    if (rows.length > 0) loadedAny = true;
  }

  if (tableSet.has('company_details')) {
    const cdRows = db.all('SELECT key, value FROM company_details');
    for (const r of cdRows) {
      target.company_details[String(r.key)] = String(r.value ?? '');
    }
  }
  if (tableSet.has('payroll_settings')) {
    const psRows = db.all('SELECT key, value FROM payroll_settings');
    for (const r of psRows) {
      target.payroll_settings[String(r.key)] = String(r.value ?? '');
    }
  }
  if (tableSet.has('sequences')) {
    const seqRows = db.all('SELECT name, value FROM sequences');
    for (const r of seqRows) {
      target.counters[String(r.name)] = Number(r.value || 0);
    }
  }
  if (tableSet.has('accounting_settings')) {
    const asRows = db.all('SELECT key, value FROM accounting_settings');
    for (const r of asRows) {
      const key = String(r.key);
      const value = String(r.value ?? '');
      target.accounting_settings[key] = value;
      if (key === 'ifrs9_ecl_policy') {
        try {
          const p = JSON.parse(value);
          if (p.stage_1_pd_12m != null) target.company_details.ifrs9_stage1_pd_pct = String(p.stage_1_pd_12m);
          if (p.stage_2_pd_lifetime != null) target.company_details.ifrs9_stage2_pd_pct = String(p.stage_2_pd_lifetime);
          if (p.lgd != null) target.company_details.ifrs9_lgd_pct = String(p.lgd);
          if (p.stage_2_days_past_due != null) target.company_details.ifrs9_stage2_dpd = String(p.stage_2_days_past_due);
          if (p.stage_3_days_past_due != null) target.company_details.ifrs9_stage3_dpd = String(p.stage_3_days_past_due);
        } catch {
          // ignore
        }
      }
    }
  }

  return loadedAny;
}

export function loadStoreFromDb(target: DataStore): boolean {
  if (!adapter) return false;
  const recRows = adapter.all('SELECT collection, id, data FROM records ORDER BY collection, id');
  const kvRows = adapter.all('SELECT key, value FROM kv_store');
  if (recRows.length === 0 && kvRows.length === 0) {
    if (loadFromRelationalTables(adapter, target)) {
      saveStoreToDb(target);
      return true;
    }
    return false;
  }

  // Clear existing arrays before hydrating
  for (const key of Object.keys(target)) {
    if (!TRANSIENT_KEYS.has(key) && Array.isArray((target as any)[key])) {
      (target as any)[key] = [];
    }
  }

  for (const r of recRows) {
    const col = String(r.collection);
    if (!Array.isArray((target as any)[col])) {
      (target as any)[col] = [];
    }
    try {
      (target as any)[col].push(JSON.parse(String(r.data)));
    } catch {
      // skip corrupted row
    }
  }

  for (const kv of kvRows) {
    const k = String(kv.key);
    try {
      const parsed = JSON.parse(String(kv.value));
      if (k === 'sessions' && Array.isArray(parsed)) {
        target.sessions = new Map<string, SessionRecord>(parsed);
      } else if (k === 'company_details' || k === 'payroll_settings' || k === 'accounting_settings' || k === 'counters') {
        (target as any)[k] = parsed && typeof parsed === 'object' ? parsed : {};
      }
    } catch {
      // skip corrupted kv
    }
  }

  return true;
}

export function saveStoreToDb(source: DataStore): void {
  if (!adapter) return;
  const now = new Date().toISOString().slice(0, 19);
  adapter.exec('BEGIN IMMEDIATE;');
  try {
    adapter.exec('DELETE FROM records;');
    for (const key of Object.keys(source)) {
      if (TRANSIENT_KEYS.has(key)) continue;
      const val = (source as any)[key];
      if (!Array.isArray(val)) continue;
      for (let i = 0; i < val.length; i++) {
        const item = val[i];
        const rowId = typeof item?.id === 'number' && Number.isFinite(item.id) ? item.id : i + 1;
        adapter.run('INSERT INTO records (collection, id, data) VALUES (?, ?, ?)', [
          key,
          rowId,
          JSON.stringify(item),
        ]);
      }
    }

    for (const k of KV_KEYS) {
      adapter.run(
        'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
        [k, JSON.stringify((source as any)[k] || {}), now]
      );
    }

    adapter.run(
      'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
      ['sessions', JSON.stringify(Array.from(source.sessions.entries())), now]
    );

    adapter.exec('COMMIT;');
    if (adapter.flush) adapter.flush();
  } catch (err) {
    try {
      adapter.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}


function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function pruneOldBackups(maxKeep = 30) {
  ensureBackupDir();
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => /^microfinance-.*\.db$/.test(f))
    .sort()
    .reverse();
  for (const old of files.slice(maxKeep)) {
    try {
      fs.unlinkSync(path.join(BACKUP_DIR, old));
    } catch {
      // ignore prune error
    }
  }
}

export function runDailyBackupIfNeeded(maxKeep = 30): string | null {
  if (!fs.existsSync(DB_PATH)) return null;
  ensureBackupDir();
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(BACKUP_DIR, `microfinance-${today}.db`);
  if (fs.existsSync(target)) return null;
  const tmpTarget = `${target}.tmp`;
  fs.copyFileSync(DB_PATH, tmpTarget);
  fs.renameSync(tmpTarget, target);
  pruneOldBackups(maxKeep);
  return target;
}

export function createBackupNow(maxKeep = 30): string | null {
  if (!fs.existsSync(DB_PATH)) return null;
  ensureBackupDir();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timePart = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const dailyTarget = path.join(BACKUP_DIR, `microfinance-${today}.db`);
  const target = fs.existsSync(dailyTarget)
    ? path.join(BACKUP_DIR, `microfinance-${today}_${timePart}.db`)
    : dailyTarget;
  const tmpTarget = `${target}.tmp`;
  fs.copyFileSync(DB_PATH, tmpTarget);
  fs.renameSync(tmpTarget, target);
  pruneOldBackups(maxKeep);
  return target;
}

export function resolveBackupPath(filename: string): string {
  const safe = path.basename(String(filename || '').trim());
  if (!/^[a-zA-Z0-9._-]+\.db$/.test(safe)) {
    throw new Error('Invalid backup filename.');
  }
  const full = path.join(BACKUP_DIR, safe);
  if (!fs.existsSync(full)) {
    throw new Error('Backup file not found.');
  }
  return full;
}

export async function restoreBackupFile(filename: string, target: DataStore): Promise<void> {
  const srcPath = resolveBackupPath(filename);
  ensureDir();
  if (fs.existsSync(DB_PATH)) {
    ensureBackupDir();
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    fs.copyFileSync(DB_PATH, path.join(BACKUP_DIR, `microfinance-pre-restore-${stamp}.db`));
  }
  const tmpDb = `${DB_PATH}.restore.tmp`;
  fs.copyFileSync(srcPath, tmpDb);
  fs.renameSync(tmpDb, DB_PATH);
  adapter = null;
  initPromise = null;
  await initDatabase();
  const loaded = loadStoreFromDb(target);
  if (!loaded) {
    throw new Error('Selected backup file did not contain valid application records.');
  }
}

export function listBackups(): Array<{ filename: string; size_bytes: number; modified_at: string }> {
  ensureBackupDir();
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .sort()
    .reverse()
    .map((filename) => {
      const st = fs.statSync(path.join(BACKUP_DIR, filename));
      return {
        filename,
        size_bytes: st.size,
        modified_at: st.mtime.toISOString().slice(0, 19),
      };
    });
}
