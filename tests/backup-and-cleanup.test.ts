import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsvList, parseEnv } from '../src/config/env.js';
import { buildBackupFileName, formatDateDDMMYYYY } from '../src/jobs/backup.job.js';
import { isManagedBackupFile, selectFilesToDelete } from '../src/jobs/cleanup.job.js';
import { filterDatabases } from '../src/services/postgres.service.js';

const baseValidEnv = {
  PG_HOST: 'localhost',
  PG_USER: 'postgres',
  PG_PASSWORD: 'secret',
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_REFRESH_TOKEN: 'refresh-token',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'root-folder',
  API_TOKEN: 'super-secret-token',
};

test('parseCsvList splits, trims and removes empty items', () => {
  assert.deepEqual(parseCsvList(' postgres, template0 , , template1 '), [
    'postgres',
    'template0',
    'template1',
  ]);
  assert.deepEqual(parseCsvList(''), []);
  assert.deepEqual(parseCsvList(undefined), []);
});

test('parseEnv validates required fields and requires API_TOKEN when API_ENABLED=true', () => {
  const parsed = parseEnv(baseValidEnv);
  assert.equal(parsed.PG_PORT, 5432);
  assert.equal(parsed.API_ENABLED, true);
  assert.equal(parsed.API_PORT, 3000);

  assert.throws(() =>
    parseEnv({
      ...baseValidEnv,
      API_ENABLED: 'true',
      API_TOKEN: '',
    })
  );

  const apiDisabled = parseEnv({
    ...baseValidEnv,
    API_ENABLED: 'false',
    API_TOKEN: '',
  });
  assert.equal(apiDisabled.API_ENABLED, false);
});

test('filterDatabases prioritizes PG_INCLUDE_DBS over PG_EXCLUDE_DBS', () => {
  const all = ['postgres', 'template0', 'zenin', 'analytics', 'billing'];

  assert.deepEqual(filterDatabases(all, [], ['postgres', 'template0']), [
    'zenin',
    'analytics',
    'billing',
  ]);

  assert.deepEqual(
    filterDatabases(all, ['zenin', 'billing'], ['zenin', 'postgres']),
    ['zenin', 'billing']
  );
});

test('formatDateDDMMYYYY and buildBackupFileName format correctly in configured timezone', () => {
  const utcDate = new Date('2026-12-03T02:30:00.000Z');
  // In America/Sao_Paulo (UTC-3), 2026-12-03T02:30Z is still 02/12/2026 23:30
  const dateTag = formatDateDDMMYYYY(utcDate, 'America/Sao_Paulo');
  assert.equal(dateTag, '02122026');
  assert.equal(buildBackupFileName('zenin', dateTag), 'zenin-backup-02122026.sql.gz');
});

test('isManagedBackupFile matches .sql and .sql.gz backup names only', () => {
  assert.equal(isManagedBackupFile('zenin-backup-02122026.sql.gz'), true);
  assert.equal(isManagedBackupFile('zenin-backup-02122026.sql'), true);
  assert.equal(isManagedBackupFile('manual-notes.txt'), false);
  assert.equal(isManagedBackupFile('zenin-backup-latest.sql.gz'), false);
});

test('selectFilesToDelete preserves keepLast newest backups and deletes only older than retentionDays', () => {
  const now = new Date('2026-12-20T12:00:00.000Z').getTime();
  const daysAgo = (days: number) =>
    new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

  // Ordered newest first (as returned by Drive API orderBy: createdTime desc)
  const files = [
    { id: '1', name: 'db-backup-20122026.sql.gz', createdTime: daysAgo(0) },
    { id: '2', name: 'db-backup-19122026.sql.gz', createdTime: daysAgo(1) },
    { id: '3', name: 'db-backup-18122026.sql.gz', createdTime: daysAgo(2) },
    { id: '4', name: 'db-backup-17122026.sql.gz', createdTime: daysAgo(3) },
    { id: '5', name: 'db-backup-16122026.sql.gz', createdTime: daysAgo(4) },
    { id: '6', name: 'db-backup-15122026.sql.gz', createdTime: daysAgo(5) },
    { id: '7', name: 'db-backup-14122026.sql.gz', createdTime: daysAgo(6) },
    // Beyond 7 newest, but still <= 7 days old -> must be kept
    { id: '8', name: 'db-backup-13122026.sql.gz', createdTime: daysAgo(7) },
    // Beyond 7 newest and > 7 days old -> must be deleted
    { id: '9', name: 'db-backup-10122026.sql.gz', createdTime: daysAgo(10) },
    // Unmanaged manual file -> must be ignored completely
    { id: '10', name: 'readme.txt', createdTime: daysAgo(30) },
  ];

  const result = selectFilesToDelete(files, 7, 7, now);
  assert.equal(result.managedCount, 9);
  assert.equal(result.keptCount, 7);
  assert.deepEqual(
    result.toDelete.map((f) => f.id),
    ['9']
  );
});
