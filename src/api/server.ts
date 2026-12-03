import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import { runBackupJob } from '../jobs/backup.job.js';
import { isManagedBackupFile, runCleanupJob } from '../jobs/cleanup.job.js';
import { getJobStatus, releaseJob, tryAcquireJob } from '../jobs/job-runner.js';
import {
  downloadDriveFileStream,
  getManagedBackupFile,
  listFolderBackups,
  listProjectFolders,
} from '../services/drive.service.js';
import { queryHistory } from '../services/history.service.js';
import { listDatabases } from '../services/postgres.service.js';
import { renderDocsHtml } from './docs-page.js';

export interface ApiAppDependencies {
  apiToken: string;
  tz: string;
  cronBackup: string;
  listDatabases: typeof listDatabases;
  listProjectFolders: typeof listProjectFolders;
  listFolderBackups: typeof listFolderBackups;
  getManagedBackupFile: typeof getManagedBackupFile;
  downloadDriveFileStream: typeof downloadDriveFileStream;
  runBackupJob: typeof runBackupJob;
  runCleanupJob: typeof runCleanupJob;
  queryHistory: typeof queryHistory;
  getJobStatus: typeof getJobStatus;
  tryAcquireJob: typeof tryAcquireJob;
  releaseJob: typeof releaseJob;
}

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Builds the Hono management API app with optional dependency overrides for unit testing.
 */
export function createApiApp(
  overrides: Partial<ApiAppDependencies> = {}
): Hono {
  const env = overrides.apiToken !== undefined ? null : getEnv();

  const deps: ApiAppDependencies = {
    apiToken: overrides.apiToken ?? env!.API_TOKEN,
    tz: overrides.tz ?? env!.TZ,
    cronBackup: overrides.cronBackup ?? env!.CRON_BACKUP,
    listDatabases: overrides.listDatabases ?? listDatabases,
    listProjectFolders: overrides.listProjectFolders ?? listProjectFolders,
    listFolderBackups: overrides.listFolderBackups ?? listFolderBackups,
    getManagedBackupFile: overrides.getManagedBackupFile ?? getManagedBackupFile,
    downloadDriveFileStream:
      overrides.downloadDriveFileStream ?? downloadDriveFileStream,
    runBackupJob: overrides.runBackupJob ?? runBackupJob,
    runCleanupJob: overrides.runCleanupJob ?? runCleanupJob,
    queryHistory: overrides.queryHistory ?? queryHistory,
    getJobStatus: overrides.getJobStatus ?? getJobStatus,
    tryAcquireJob: overrides.tryAcquireJob ?? tryAcquireJob,
    releaseJob: overrides.releaseJob ?? releaseJob,
  };

  const app = new Hono();

  const PUBLIC_PATHS = new Set(['/', '/docs', '/health']);

  app.get('/', (c) => {
    return c.redirect('/docs', 302);
  });

  app.get('/docs', (c) => {
    return c.html(renderDocsHtml());
  });

  app.get('/health', (c) => {
    return c.json({
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      scheduler: {
        tz: deps.tz,
        cronBackup: deps.cronBackup,
      },
      jobStatus: deps.getJobStatus(),
    });
  });

  app.use('*', async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path)) {
      return next();
    }

    const authHeader = c.req.header('authorization') ?? '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !deps.apiToken || !timingSafeTokenMatch(match[1], deps.apiToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    return next();
  });

  app.get('/databases', async (c) => {
    try {
      const databases = await deps.listDatabases();
      return c.json({ databases, count: databases.length });
    } catch (err) {
      logger.error({ err }, 'Erro ao consultar bancos no PostgreSQL via API');
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  app.get('/backups', async (c) => {
    try {
      const folders = await deps.listProjectFolders();
      const summaries = await Promise.all(
        folders.map(async (folder) => {
          const allFiles = await deps.listFolderBackups(folder.id);
          const files = allFiles.filter((f) => isManagedBackupFile(f.name));
          const totalSizeBytes = files.reduce(
            (sum, file) => sum + (file.sizeBytes ?? 0),
            0
          );

          return {
            database: folder.name,
            folderId: folder.id,
            count: files.length,
            totalSizeBytes,
            latestBackup: files[0] ?? null,
            files,
          };
        })
      );

      return c.json({
        databases: summaries,
        totalDatabases: summaries.length,
        totalBackups: summaries.reduce((sum, item) => sum + item.count, 0),
      });
    } catch (err) {
      logger.error({ err }, 'Erro ao listar backups no Google Drive via API');
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  app.get('/backups/:fileId/download', async (c) => {
    const fileId = c.req.param('fileId');
    try {
      const metadata = await deps.getManagedBackupFile(fileId);
      if (!metadata) {
        return c.json({ error: 'Arquivo de backup não encontrado' }, 404);
      }

      const nodeStream = await deps.downloadDriveFileStream(fileId);
      const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

      const headers: Record<string, string> = {
        'Content-Type': metadata.mimeType,
        'Content-Disposition': `attachment; filename="${metadata.name.replace(/"/g, '')}"`,
      };
      if (metadata.sizeBytes !== null) {
        headers['Content-Length'] = String(metadata.sizeBytes);
      }

      return new Response(webStream, { status: 200, headers });
    } catch (err) {
      logger.error({ err, fileId }, 'Erro ao baixar backup do Drive via API');
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  app.post('/backups/run', async (c) => {
    let targetDatabase: string | undefined;
    try {
      const body = (await c.req.json().catch(() => ({}))) as {
        database?: unknown;
      };
      if (typeof body.database === 'string' && body.database.trim().length > 0) {
        targetDatabase = body.database.trim();
      }
    } catch {
      targetDatabase = undefined;
    }

    if (targetDatabase) {
      try {
        const available = await deps.listDatabases();
        if (!available.includes(targetDatabase)) {
          return c.json(
            {
              error: `Banco '${targetDatabase}' não encontrado ou excluído pelos filtros.`,
              available,
            },
            404
          );
        }
      } catch (err) {
        return c.json({ error: (err as Error).message }, 500);
      }
    }

    if (!deps.tryAcquireJob('backup', targetDatabase)) {
      return c.json(
        {
          error: 'Já existe uma execução em andamento.',
          jobStatus: deps.getJobStatus(),
        },
        409
      );
    }

    const startedAt = new Date().toISOString();
    void deps
      .runBackupJob({ targetDatabase, trigger: 'api' })
      .catch((err) => {
        logger.error({ err }, 'Erro inesperado no backup disparado pela API');
      })
      .finally(() => {
        deps.releaseJob();
      });

    return c.json(
      {
        status: 'started',
        targetDatabase: targetDatabase ?? 'all',
        startedAt,
      },
      202
    );
  });

  app.post('/cleanup/run', async (c) => {
    let dryRun = false;
    try {
      const body = (await c.req.json().catch(() => ({}))) as {
        dryRun?: unknown;
      };
      if (typeof body.dryRun === 'boolean') {
        dryRun = body.dryRun;
      }
    } catch {
      dryRun = false;
    }

    if (!dryRun && !deps.tryAcquireJob('cleanup')) {
      return c.json(
        {
          error: 'Já existe uma execução em andamento.',
          jobStatus: deps.getJobStatus(),
        },
        409
      );
    }

    try {
      const report = await deps.runCleanupJob({ dryRun, trigger: 'api' });
      return c.json(report, 200);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    } finally {
      if (!dryRun) {
        deps.releaseJob();
      }
    }
  });

  app.get('/history', (c) => {
    const rawType = c.req.query('type');
    const type =
      rawType === 'backups' || rawType === 'cleanups' ? rawType : 'all';
    const database = c.req.query('database') || undefined;
    const limit = c.req.query('limit') ? Number(c.req.query('limit')) : 50;
    const offset = c.req.query('offset') ? Number(c.req.query('offset')) : 0;

    const result = deps.queryHistory({
      type,
      database,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    return c.json(result);
  });

  app.get('/jobs/status', (c) => {
    return c.json(deps.getJobStatus());
  });

  return app;
}
