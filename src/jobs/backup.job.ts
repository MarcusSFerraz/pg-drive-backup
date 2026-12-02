import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ensureProjectFolder, uploadBackupFile } from '../services/drive.service.js';
import { recordBackupEvent, TriggerType } from '../services/history.service.js';
import { notifyError } from '../services/notifier.service.js';
import { dumpDatabaseGzip, listDatabases } from '../services/postgres.service.js';

export interface RunBackupOptions {
  targetDatabase?: string;
  trigger?: TriggerType;
}

export interface BackupDatabaseResult {
  database: string;
  fileName: string;
  status: 'success' | 'error';
  driveFileId?: string;
  sizeBytes?: number;
  durationMs: number;
  error?: string;
}

/**
 * Formats a Date as ddMMyyyy in the given IANA timezone.
 */
export function formatDateDDMMYYYY(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}${get('month')}${get('year')}`;
}

/**
 * Builds the standardized compressed backup filename for a database and date tag.
 */
export function buildBackupFileName(dbName: string, dateTag: string): string {
  return `${dbName}-backup-${dateTag}.sql.gz`;
}

/**
 * Discovers PostgreSQL databases, generates gzipped SQL dumps, uploads them to Google Drive,
 * and persists execution outcomes to SQLite history.
 */
export async function runBackupJob(
  options: RunBackupOptions = {}
): Promise<BackupDatabaseResult[]> {
  const env = getEnv();
  const trigger: TriggerType = options.trigger ?? 'cli';
  logger.info(
    { trigger, targetDatabase: options.targetDatabase },
    'Iniciando rotina de backup PostgreSQL → Google Drive'
  );

  const dateTag = formatDateDDMMYYYY(new Date(), env.TZ);

  let databases: string[];
  try {
    databases = await listDatabases();
  } catch (err) {
    const message = (err as Error).message;
    logger.error({ err }, 'Erro ao listar bancos no PostgreSQL');
    await notifyError(`Erro ao listar bancos no PostgreSQL: ${message}`);
    return [];
  }

  if (options.targetDatabase) {
    if (!databases.includes(options.targetDatabase)) {
      logger.warn(
        { targetDatabase: options.targetDatabase, available: databases },
        'Banco solicitado não encontrado ou excluído pelos filtros'
      );
      return [];
    }
    databases = [options.targetDatabase];
  }

  logger.info(
    { databases },
    `${databases.length} banco(s) encontrado(s) para backup`
  );

  const results: BackupDatabaseResult[] = [];

  for (const db of databases) {
    const fileName = buildBackupFileName(db, dateTag);
    const localPath = path.join(os.tmpdir(), fileName);
    const startedAt = Date.now();

    try {
      logger.info({ db, fileName }, 'Gerando dump SQL comprimido (.sql.gz)...');
      await dumpDatabaseGzip(db, localPath);

      const stat = await fs.stat(localPath);
      const folderId = await ensureProjectFolder(db);
      const driveFileId = await uploadBackupFile(folderId, fileName, localPath);
      const durationMs = Date.now() - startedAt;

      recordBackupEvent({
        databaseName: db,
        fileName,
        driveFileId,
        sizeBytes: stat.size,
        durationMs,
        status: 'success',
        triggerType: trigger,
      });

      logger.info(
        { db, fileName, driveFileId, sizeBytes: stat.size, durationMs },
        `Upload concluído para /${db}/${fileName}`
      );

      results.push({
        database: db,
        fileName,
        status: 'success',
        driveFileId,
        sizeBytes: stat.size,
        durationMs,
      });
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const errorMessage = (err as Error).message;

      recordBackupEvent({
        databaseName: db,
        fileName,
        durationMs,
        status: 'error',
        errorMessage,
        triggerType: trigger,
      });

      logger.error({ err, db }, 'Falha no backup do banco');
      await notifyError(`Falha no backup do banco **${db}**: ${errorMessage}`);

      results.push({
        database: db,
        fileName,
        status: 'error',
        durationMs,
        error: errorMessage,
      });
    } finally {
      await fs.rm(localPath, { force: true }).catch(() => {});
    }
  }

  logger.info('Rotina de backup finalizada');
  return results;
}
