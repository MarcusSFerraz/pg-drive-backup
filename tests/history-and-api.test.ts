import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createApiApp } from '../src/api/server.js';
import {
  closeHistoryDb,
  initHistoryDb,
  queryHistory,
  recordBackupEvent,
  recordCleanupEvent,
} from '../src/services/history.service.js';

test('history.service stores and queries backup and cleanup records with filters', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-backup-test-'));
  const dbPath = path.join(tempDir, 'history.db');

  try {
    initHistoryDb(dbPath);

    recordBackupEvent({
      databaseName: 'zenin',
      fileName: 'zenin-backup-02122026.sql.gz',
      driveFileId: 'file-1',
      sizeBytes: 1024,
      durationMs: 320,
      status: 'success',
      triggerType: 'cron',
    });

    recordBackupEvent({
      databaseName: 'billing',
      fileName: 'billing-backup-02122026.sql.gz',
      status: 'error',
      errorMessage: 'connection refused',
      triggerType: 'api',
    });

    recordCleanupEvent({
      databaseName: 'zenin',
      fileName: 'zenin-backup-01112026.sql.gz',
      driveFileId: 'old-file-1',
      sizeBytes: 900,
      triggerType: 'cron',
    });

    const all = queryHistory({ type: 'all' });
    assert.equal(all.totals.backups, 2);
    assert.equal(all.totals.cleanups, 1);
    assert.equal(all.backups[0].databaseName, 'billing');
    assert.equal(all.backups[0].status, 'error');

    const zeninOnly = queryHistory({ type: 'backups', database: 'zenin' });
    assert.equal(zeninOnly.totals.backups, 1);
    assert.equal(zeninOnly.backups[0].driveFileId, 'file-1');
    assert.equal(zeninOnly.cleanups.length, 0);
  } finally {
    closeHistoryDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Hono API enforces Bearer auth and serves management endpoints', async () => {
  let jobRunning = false;

  const app = createApiApp({
    apiToken: 'test-token-123',
    tz: 'America/Sao_Paulo',
    cronBackup: '0 1 * * *',
    listDatabases: async () => ['zenin', 'analytics'],
    listProjectFolders: async () => [{ id: 'folder-1', name: 'zenin' }],
    listFolderBackups: async () => [
      {
        id: 'file-1',
        name: 'zenin-backup-02122026.sql.gz',
        createdTime: '2026-12-02T06:00:00.000Z',
        sizeBytes: 2048,
      },
    ],
    getManagedBackupFile: async (fileId) =>
      fileId === 'file-1'
        ? {
            id: 'file-1',
            name: 'zenin-backup-02122026.sql.gz',
            mimeType: 'application/gzip',
            sizeBytes: 4,
          }
        : null,
    downloadDriveFileStream: async () => Readable.from([Buffer.from('test')]),
    runBackupJob: async () => [],
    runCleanupJob: async ({ dryRun }) => ({
      dryRun: Boolean(dryRun),
      keepLast: 7,
      totalDeleted: 1,
      folders: [
        {
          database: 'zenin',
          totalManaged: 8,
          kept: 7,
          deleted: [
            {
              id: 'old-1',
              name: 'zenin-backup-20112026.sql.gz',
              createdTime: '2026-11-20T06:00:00.000Z',
              sizeBytes: 1000,
            },
          ],
        },
      ],
    }),
    queryHistory: () => ({
      backups: [],
      cleanups: [],
      totals: { backups: 0, cleanups: 0 },
    }),
    getJobStatus: () => ({
      running: jobRunning,
      currentJob: jobRunning
        ? { type: 'backup', startedAt: '2026-12-02T12:00:00.000Z' }
        : null,
    }),
    tryAcquireJob: () => {
      if (jobRunning) return false;
      jobRunning = true;
      return true;
    },
    releaseJob: () => {
      jobRunning = false;
    },
  });

  // /health is public
  const healthRes = await app.request('/health');
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { status: string };
  assert.equal(healthJson.status, 'ok');

  // Protected route without token -> 401
  const unauthRes = await app.request('/databases');
  assert.equal(unauthRes.status, 401);

  const authHeaders = { Authorization: 'Bearer test-token-123' };

  // /databases
  const dbsRes = await app.request('/databases', { headers: authHeaders });
  assert.equal(dbsRes.status, 200);
  assert.deepEqual(await dbsRes.json(), {
    databases: ['zenin', 'analytics'],
    count: 2,
  });

  // /backups
  const backupsRes = await app.request('/backups', { headers: authHeaders });
  assert.equal(backupsRes.status, 200);
  const backupsJson = (await backupsRes.json()) as {
    totalDatabases: number;
    totalBackups: number;
  };
  assert.equal(backupsJson.totalDatabases, 1);
  assert.equal(backupsJson.totalBackups, 1);

  // /backups/:fileId/download
  const dlRes = await app.request('/backups/file-1/download', {
    headers: authHeaders,
  });
  assert.equal(dlRes.status, 200);
  assert.equal(await dlRes.text(), 'test');

  // /backups/run for unknown db -> 404
  const notFoundRes = await app.request('/backups/run', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ database: 'missing_db' }),
  });
  assert.equal(notFoundRes.status, 404);

  // /backups/run for valid db -> 202
  const runRes = await app.request('/backups/run', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ database: 'zenin' }),
  });
  assert.equal(runRes.status, 202);

  // /cleanup/run dryRun -> 200
  const cleanupRes = await app.request('/cleanup/run', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dryRun: true }),
  });
  assert.equal(cleanupRes.status, 200);
  const cleanupJson = (await cleanupRes.json()) as {
    dryRun: boolean;
    totalDeleted: number;
  };
  assert.equal(cleanupJson.dryRun, true);
  assert.equal(cleanupJson.totalDeleted, 1);

  // / redirects publicly to /docs
  const rootRes = await app.request('/');
  assert.equal(rootRes.status, 302);
  assert.equal(rootRes.headers.get('location'), '/docs');

  // /docs returns public interactive HTML documentation
  const docsRes = await app.request('/docs');
  assert.equal(docsRes.status, 200);
  assert.match(docsRes.headers.get('content-type') ?? '', /^text\/html/i);
  const docsHtml = await docsRes.text();
  for (const expectedPath of [
    '/health',
    '/databases',
    '/backups',
    '/backups/:fileId/download',
    '/backups/run',
    '/cleanup/run',
    '/history',
    '/jobs/status',
  ]) {
    assert.ok(docsHtml.includes(expectedPath), `docs HTML should include ${expectedPath}`);
  }
  assert.ok(docsHtml.includes('Bearer &lt;API_TOKEN&gt;'));
  assert.ok(docsHtml.includes('Try it out'));
});
