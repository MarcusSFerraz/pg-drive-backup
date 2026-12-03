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

const BACKUP_FILENAME_REGEX = /^.+-backup-(\d{2})(\d{2})(\d{4})\.sql(\.gz)?$/;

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
  keepLast: number;
  totalDeleted: number;
  folders: CleanupFolderSummary[];
}

export interface RunCleanupOptions {
  dryRun?: boolean;
  trigger?: TriggerType;
}

export interface CleanupFolderOptions {
  keepLast: number;
  dryRun: boolean;
  trigger: TriggerType;
}

/**
 * Checks whether a Drive filename follows the managed backup naming convention.
 */
export function isManagedBackupFile(fileName: string): boolean {
  return BACKUP_FILENAME_REGEX.test(fileName);
}

/**
 * Extracts the UTC midnight timestamp from a managed backup filename (`DDMMYYYY`), or null if invalid.
 */
export function parseBackupFileDateMs(fileName: string): number | null {
  const match = fileName.match(BACKUP_FILENAME_REGEX);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));

  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }

  return candidate.getTime();
}

function getBackupSortTimestamps(
  file: Pick<DriveBackupFile, 'name' | 'createdTime'>
): { primaryMs: number; createdMs: number } {
  const parsedCreatedMs = new Date(file.createdTime).getTime();
  const createdMs = Number.isNaN(parsedCreatedMs) ? 0 : parsedCreatedMs;
  const nameDateMs = parseBackupFileDateMs(file.name);
  return {
    primaryMs: nameDateMs ?? createdMs,
    createdMs,
  };
}

/**
 * Selects backup files eligible for permanent deletion:
 * sorts managed files newest-first by filename date (falling back to Drive `createdTime`),
 * preserves the newest `keepLast` files, and marks all older excess files for deletion.
 */
export function selectFilesToDelete<
  T extends Pick<DriveBackupFile, 'id' | 'name' | 'createdTime'>,
>(files: T[], keepLast: number): {
  managedCount: number;
  keptCount: number;
  toDelete: T[];
} {
  const safeKeepLast = Math.max(keepLast, 0);
  const managedFiles = files
    .filter((f) => isManagedBackupFile(f.name))
    .sort((a, b) => {
      const tsA = getBackupSortTimestamps(a);
      const tsB = getBackupSortTimestamps(b);
      if (tsB.primaryMs !== tsA.primaryMs) {
        return tsB.primaryMs - tsA.primaryMs;
      }
      return tsB.createdMs - tsA.createdMs;
    });

  const protectedFiles = managedFiles.slice(0, safeKeepLast);
  const toDelete = managedFiles.slice(safeKeepLast);

  return {
    managedCount: managedFiles.length,
    keptCount: protectedFiles.length,
    toDelete,
  };
}

/**
 * Applies retention cleanup to a single Google Drive project folder, keeping at most `keepLast` backups.
 */
export async function cleanupProjectFolder(
  folder: { id: string; name: string },
  options: CleanupFolderOptions
): Promise<CleanupFolderSummary> {
  const files = await listFolderBackups(folder.id);
  const { managedCount, keptCount, toDelete } = selectFilesToDelete(
    files,
    options.keepLast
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
    if (options.dryRun) {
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
        triggerType: options.trigger,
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
  }

  return {
    database: folder.name,
    totalManaged: managedCount,
    kept: keptCount,
    deleted: deletedItems,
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
    { dryRun, trigger, keepLast: env.RETENTION_KEEP_LAST },
    'Iniciando rotina de limpeza no Google Drive'
  );

  const report: CleanupReport = {
    dryRun,
    keepLast: env.RETENTION_KEEP_LAST,
    totalDeleted: 0,
    folders: [],
  };

  try {
    const folders = await listProjectFolders();

    for (const folder of folders) {
      const summary = await cleanupProjectFolder(folder, {
        keepLast: env.RETENTION_KEEP_LAST,
        dryRun,
        trigger,
      });

      report.totalDeleted += summary.deleted.length;
      report.folders.push(summary);
    }

    logger.info({ dryRun, totalDeleted: report.totalDeleted }, 'Rotina de limpeza finalizada');
    return report;
  } catch (err) {
    logger.error({ err }, 'Erro na rotina de limpeza');
    await notifyError(`Erro na limpeza do Drive: ${(err as Error).message}`);
    throw err;
  }
}
