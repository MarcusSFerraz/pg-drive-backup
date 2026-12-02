import path from 'node:path';
import { serve } from '@hono/node-server';
import cron from 'node-cron';
import { createApiApp } from './api/server.js';
import { getEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { runBackupJob } from './jobs/backup.job.js';
import { runCleanupJob } from './jobs/cleanup.job.js';
import { releaseJob, tryAcquireJob } from './jobs/job-runner.js';
import { closeHistoryDb, initHistoryDb } from './services/history.service.js';

const env = getEnv();
initHistoryDb(path.join(env.DATA_DIR, 'history.db'));

const args = process.argv.slice(2);

if (args.includes('--run-backup')) {
  try {
    await runBackupJob({ trigger: 'cli' });
  } finally {
    closeHistoryDb();
  }
  process.exit(0);
}

if (args.includes('--run-cleanup')) {
  const dryRun = args.includes('--dry-run');
  try {
    await runCleanupJob({ dryRun, trigger: 'cli' });
  } finally {
    closeHistoryDb();
  }
  process.exit(0);
}

const backupTask = cron.schedule(
  env.CRON_BACKUP,
  async () => {
    if (!tryAcquireJob('backup')) {
      logger.warn('Cron de backup ignorado: já existe um job em execução');
      return;
    }
    try {
      await runBackupJob({ trigger: 'cron' });
    } finally {
      releaseJob();
    }
  },
  { timezone: env.TZ }
);

const cleanupTask = cron.schedule(
  env.CRON_CLEANUP,
  async () => {
    if (!tryAcquireJob('cleanup')) {
      logger.warn('Cron de limpeza ignorado: já existe um job em execução');
      return;
    }
    try {
      await runCleanupJob({ dryRun: false, trigger: 'cron' });
    } finally {
      releaseJob();
    }
  },
  { timezone: env.TZ }
);

let httpServer: ReturnType<typeof serve> | null = null;
if (env.API_ENABLED) {
  const app = createApiApp();
  httpServer = serve(
    {
      fetch: app.fetch,
      port: env.API_PORT,
    },
    (info) => {
      logger.info({ port: info.port }, 'API HTTP pg-drive-backup iniciada');
    }
  );
}

logger.info(
  {
    tz: env.TZ,
    cronBackup: env.CRON_BACKUP,
    cronCleanup: env.CRON_CLEANUP,
    retentionDays: env.RETENTION_DAYS,
    keepLast: env.RETENTION_KEEP_LAST,
    apiEnabled: env.API_ENABLED,
    apiPort: env.API_PORT,
  },
  'Agendador pg-drive-backup iniciado'
);

function shutdown(signal: string): void {
  logger.info({ signal }, 'Encerrando pg-drive-backup...');
  backupTask.stop();
  cleanupTask.stop();

  const finalize = () => {
    closeHistoryDb();
    process.exit(0);
  };

  if (httpServer) {
    httpServer.close(() => finalize());
  } else {
    finalize();
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
