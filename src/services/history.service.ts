import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type TriggerType = 'cron' | 'api' | 'cli';

export interface BackupHistoryRecord {
  id: number;
  databaseName: string;
  fileName: string;
  driveFileId: string | null;
  sizeBytes: number | null;
  durationMs: number | null;
  status: 'success' | 'error';
  errorMessage: string | null;
  triggerType: TriggerType;
  createdAt: string;
}

export interface CleanupHistoryRecord {
  id: number;
  databaseName: string;
  fileName: string;
  driveFileId: string;
  fileCreatedAt: string | null;
  sizeBytes: number | null;
  triggerType: TriggerType;
  deletedAt: string;
}

export interface RecordBackupInput {
  databaseName: string;
  fileName: string;
  driveFileId?: string | null;
  sizeBytes?: number | null;
  durationMs?: number | null;
  status: 'success' | 'error';
  errorMessage?: string | null;
  triggerType: TriggerType;
  createdAt?: string;
}

export interface RecordCleanupInput {
  databaseName: string;
  fileName: string;
  driveFileId: string;
  fileCreatedAt?: string | null;
  sizeBytes?: number | null;
  triggerType: TriggerType;
  deletedAt?: string;
}

export interface HistoryQueryOptions {
  type?: 'all' | 'backups' | 'cleanups';
  database?: string;
  limit?: number;
  offset?: number;
}

export interface HistoryQueryResult {
  backups: BackupHistoryRecord[];
  cleanups: CleanupHistoryRecord[];
  totals: {
    backups: number;
    cleanups: number;
  };
}

let dbInstance: DatabaseSync | null = null;

/**
 * Initializes the SQLite history database and creates required tables if missing.
 */
export function initHistoryDb(dbPath: string): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      database_name TEXT NOT NULL,
      file_name TEXT NOT NULL,
      drive_file_id TEXT,
      size_bytes INTEGER,
      duration_ms INTEGER,
      status TEXT NOT NULL CHECK (status IN ('success', 'error')),
      error_message TEXT,
      trigger_type TEXT NOT NULL CHECK (trigger_type IN ('cron', 'api', 'cli')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_backup_history_db_created
      ON backup_history (database_name, created_at DESC);

    CREATE TABLE IF NOT EXISTS cleanup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      database_name TEXT NOT NULL,
      file_name TEXT NOT NULL,
      drive_file_id TEXT NOT NULL,
      file_created_at TEXT,
      size_bytes INTEGER,
      trigger_type TEXT NOT NULL CHECK (trigger_type IN ('cron', 'api', 'cli')),
      deleted_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cleanup_history_db_deleted
      ON cleanup_history (database_name, deleted_at DESC);
  `);

  dbInstance = db;
  return db;
}

/**
 * Closes the active SQLite connection (useful for graceful shutdown and tests).
 */
export function closeHistoryDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function getDb(): DatabaseSync | null {
  return dbInstance;
}

/**
 * Persists a backup execution outcome (success or error) if the history DB is initialized.
 */
export function recordBackupEvent(input: RecordBackupInput): void {
  const db = getDb();
  if (!db) return;

  const stmt = db.prepare(`
    INSERT INTO backup_history (
      database_name, file_name, drive_file_id, size_bytes,
      duration_ms, status, error_message, trigger_type, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    input.databaseName,
    input.fileName,
    input.driveFileId ?? null,
    input.sizeBytes ?? null,
    input.durationMs ?? null,
    input.status,
    input.errorMessage ?? null,
    input.triggerType,
    input.createdAt ?? new Date().toISOString()
  );
}

/**
 * Persists a deleted backup file event if the history DB is initialized.
 */
export function recordCleanupEvent(input: RecordCleanupInput): void {
  const db = getDb();
  if (!db) return;

  const stmt = db.prepare(`
    INSERT INTO cleanup_history (
      database_name, file_name, drive_file_id, file_created_at,
      size_bytes, trigger_type, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    input.databaseName,
    input.fileName,
    input.driveFileId,
    input.fileCreatedAt ?? null,
    input.sizeBytes ?? null,
    input.triggerType,
    input.deletedAt ?? new Date().toISOString()
  );
}

interface RawBackupRow {
  id: number;
  database_name: string;
  file_name: string;
  drive_file_id: string | null;
  size_bytes: number | null;
  duration_ms: number | null;
  status: 'success' | 'error';
  error_message: string | null;
  trigger_type: TriggerType;
  created_at: string;
}

interface RawCleanupRow {
  id: number;
  database_name: string;
  file_name: string;
  drive_file_id: string;
  file_created_at: string | null;
  size_bytes: number | null;
  trigger_type: TriggerType;
  deleted_at: string;
}

/**
 * Queries persisted backup and cleanup history with optional database filtering and pagination.
 */
export function queryHistory(options: HistoryQueryOptions = {}): HistoryQueryResult {
  const db = getDb();
  if (!db) {
    return { backups: [], cleanups: [], totals: { backups: 0, cleanups: 0 } };
  }

  const type = options.type ?? 'all';
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const dbFilter = options.database?.trim() || null;

  const whereClause = dbFilter ? 'WHERE database_name = ?' : '';
  const filterParams = dbFilter ? [dbFilter] : [];

  let backups: BackupHistoryRecord[] = [];
  let backupsTotal = 0;
  if (type === 'all' || type === 'backups') {
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM backup_history ${whereClause}`)
      .get(...filterParams) as { total: number };
    backupsTotal = countRow.total;

    const rows = db
      .prepare(
        `SELECT * FROM backup_history ${whereClause} ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .all(...filterParams, limit, offset) as unknown as RawBackupRow[];

    backups = rows.map((row) => ({
      id: row.id,
      databaseName: row.database_name,
      fileName: row.file_name,
      driveFileId: row.drive_file_id,
      sizeBytes: row.size_bytes,
      durationMs: row.duration_ms,
      status: row.status,
      errorMessage: row.error_message,
      triggerType: row.trigger_type,
      createdAt: row.created_at,
    }));
  }

  let cleanups: CleanupHistoryRecord[] = [];
  let cleanupsTotal = 0;
  if (type === 'all' || type === 'cleanups') {
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM cleanup_history ${whereClause}`)
      .get(...filterParams) as { total: number };
    cleanupsTotal = countRow.total;

    const rows = db
      .prepare(
        `SELECT * FROM cleanup_history ${whereClause} ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .all(...filterParams, limit, offset) as unknown as RawCleanupRow[];

    cleanups = rows.map((row) => ({
      id: row.id,
      databaseName: row.database_name,
      fileName: row.file_name,
      driveFileId: row.drive_file_id,
      fileCreatedAt: row.file_created_at,
      sizeBytes: row.size_bytes,
      triggerType: row.trigger_type,
      deletedAt: row.deleted_at,
    }));
  }

  return {
    backups,
    cleanups,
    totals: {
      backups: backupsTotal,
      cleanups: cleanupsTotal,
    },
  };
}
