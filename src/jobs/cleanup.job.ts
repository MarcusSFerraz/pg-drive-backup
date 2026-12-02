import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  deleteFilePermanently,
  DriveBackupFile,
  listFolderBackups,
  listProjectFolders,
} from '../services/drive.service.js';
import { recordCleanupEvent, TriggerType } from '../services/history.service.js';
import { notifyError } from '../services/notifier.service.js';

const BACKUP_FILENAME_REGEX = /^.+-backup-\d{8}\.sql(\.gz)?$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CleanupFolderSummary {
  database: string;
  totalManaged: number;
  kept: number;
  deleted: Array<{
    id: string;
    name: string;
    createdTime: string;
    sizeBytes: number | null;
  }>;
}

export interface CleanupReport {
  dryRun: boolean;
  retentionDays: number;
  keepLast: number;
  totalDeleted: number;
  folders: CleanupFolderSummary[];
}

export interface RunCleanupOptions {
  dryRun?: boolean;
  trigger?: TriggerType;
}

/**
 * Checks whether a Drive filename follows the managed backup naming convention.
 */
export function isManagedBackupFile(fileName: string): boolean {
  return BACKUP_FILENAME_REGEX.test(fileName);
}

/**
 * Selects backup files eligible for permanent deletion:
 * always preserves the newest `keepLast` managed files, and marks older ones exceeding `retentionDays`.
 */
export function selectFilesToDelete<
  T extends Pick<DriveBackupFile, 'id' | 'name' | 'createdTime'>,
>(files: T[], keepLast: number, retentionDays: number, nowMs = Date.now()): {
  managedCount: number;
  keptCount: number;
  toDelete: T[];
} {
  const managedFiles = files.filter((f) => isManagedBackupFile(f.name));
  const protectedFiles = managedFiles.slice(0, keepLast);
  const candidates = managedFiles.slice(keepLast);
  const maxAgeMs = retentionDays * DAY_MS;

  const toDelete = candidates.filter((file) => {
    const createdMs = new Date(file.createdTime).getTime();
    if (Number.isNaN(createdMs)) return false;
    return nowMs - createdMs > maxAgeMs;
  });

  return {
    managedCount: managedFiles.length,
    keptCount: protectedFiles.length,
    toDelete,
  };
}

/**
 * Executes retention cleanup across all project folders in Google Drive.
 */
export async function runCleanupJob(
  options: RunCleanupOptions = {}
): Promise<CleanupReport> {
  const env = getEnv();
  const dryRun = options.dryRun ?? false;
  const trigger: TriggerType = options.trigger ?? 'cli';

  logger.info(
    { dryRun, trigger },
    'Iniciando rotina de limpeza semanal no Google Drive'
  );

  const report: CleanupReport = {
    dryRun,
    retentionDays: env.RETENTION_DAYS,
    keepLast: env.RETENTION_KEEP_LAST,
    totalDeleted: 0,
    folders: [],
  };

  try {
    const folders = await listProjectFolders();
    const nowMs = Date.now();

    for (const folder of folders) {
      const files = await listFolderBackups(folder.id);
      const { managedCount, keptCount, toDelete } = selectFilesToDelete(
        files,
        env.RETENTION_KEEP_LAST,
        env.RETENTION_DAYS,
        nowMs
      );

      logger.info(
        {
          project: folder.name,
          totalFiles: files.length,
          managedCount,
          kept: keptCount,
          eligibleForDeletion: toDelete.length,
        },
        'Analisando retenção da pasta'
      );

      const deletedItems: CleanupFolderSummary['deleted'] = [];

      for (const file of toDelete) {
        if (dryRun) {
          logger.info(
            { project: folder.name, file: file.name },
            '[DRY-RUN] Seria excluído'
          );
        } else {
          await deleteFilePermanently(file.id);
          recordCleanupEvent({
            databaseName: folder.name,
            fileName: file.name,
            driveFileId: file.id,
            fileCreatedAt: file.createdTime,
            sizeBytes: file.sizeBytes,
            triggerType: trigger,
          });
          logger.info(
            { project: folder.name, file: file.name },
            'Backup antigo excluído'
          );
        }

        deletedItems.push({
          id: file.id,
          name: file.name,
          createdTime: file.createdTime,
          sizeBytes: file.sizeBytes,
        });
        report.totalDeleted += 1;
      }

      report.folders.push({
        database: folder.name,
        totalManaged: managedCount,
        kept: keptCount,
        deleted: deletedItems,
      });
    }

    logger.info({ dryRun, totalDeleted: report.totalDeleted }, 'Rotina de limpeza finalizada');
    return report;
  } catch (err) {
    logger.error({ err }, 'Erro na rotina de limpeza semanal');
    await notifyError(`Erro na limpeza semanal do Drive: ${(err as Error).message}`);
    throw err;
  }
}
