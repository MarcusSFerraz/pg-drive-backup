import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsvList, parseEnv } from '../src/config/env.js';
import {
  buildBackupFileName,
  formatDateDDMMYYYY,
  formatYesterdayDDMMYYYY,
} from '../src/jobs/backup.job.js';
import {
  isManagedBackupFile,
  parseBackupFileDateMs,
  selectFilesToDelete,
} from '../src/jobs/cleanup.job.js';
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
  assert.equal(parsed.CRON_BACKUP, '0 1 * * *');
  assert.equal(parsed.RETENTION_KEEP_LAST, 7);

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

test('formatYesterdayDDMMYYYY returns the previous calendar day in configured timezone', () => {
  // 2026-12-03 01:00 BRT (04:00 UTC) -> yesterday is 02/12/2026
  const brtOneAm = new Date('2026-12-03T04:00:00.000Z');
  assert.equal(formatYesterdayDDMMYYYY(brtOneAm, 'America/Sao_Paulo'), '02122026');

  // 2026-01-01 01:00 BRT (04:00 UTC) -> yesterday crosses year boundary to 31/12/2025
  const newYearOneAm = new Date('2026-01-01T04:00:00.000Z');
  assert.equal(formatYesterdayDDMMYYYY(newYearOneAm, 'America/Sao_Paulo'), '31122025');
});

test('parseBackupFileDateMs extracts UTC midnight from valid backup filenames', () => {
  assert.equal(
    parseBackupFileDateMs('zenin-backup-02122026.sql.gz'),
    Date.UTC(2026, 11, 2)
  );
  assert.equal(parseBackupFileDateMs('zenin-backup-31022026.sql.gz'), null);
  assert.equal(parseBackupFileDateMs('readme.txt'), null);
});

test('isManagedBackupFile matches .sql and .sql.gz backup names only', () => {
  assert.equal(isManagedBackupFile('zenin-backup-02122026.sql.gz'), true);
  assert.equal(isManagedBackupFile('zenin-backup-02122026.sql'), true);
  assert.equal(isManagedBackupFile('manual-notes.txt'), false);
  assert.equal(isManagedBackupFile('zenin-backup-latest.sql.gz'), false);
});

test('selectFilesToDelete keeps exactly keepLast newest backups ordered by filename date (fallback createdTime)', () => {
  const daysAgo = (days: number) =>
    new Date(Date.UTC(2026, 11, 20, 4, 0, 0) - days * 24 * 60 * 60 * 1000).toISOString();

  // Intentionally unordered to verify sorting by filename date
  const files = [
    { id: '8', name: 'db-backup-12122026.sql.gz', createdTime: daysAgo(8) },
    { id: '1', name: 'db-backup-19122026.sql.gz', createdTime: daysAgo(1) },
    { id: '9', name: 'db-backup-10122026.sql.gz', createdTime: daysAgo(0) }, // newer createdTime, but older filename date
    { id: '3', name: 'db-backup-17122026.sql.gz', createdTime: daysAgo(3) },
    { id: '2', name: 'db-backup-18122026.sql.gz', createdTime: daysAgo(2) },
    { id: '4', name: 'db-backup-16122026.sql.gz', createdTime: daysAgo(4) },
    { id: '5', name: 'db-backup-15122026.sql.gz', createdTime: daysAgo(5) },
    { id: '6', name: 'db-backup-14122026.sql.gz', createdTime: daysAgo(6) },
    { id: '7', name: 'db-backup-13122026.sql.gz', createdTime: daysAgo(7) },
    // Unmanaged manual file -> must be ignored completely
    { id: '10', name: 'readme.txt', createdTime: daysAgo(30) },
  ];

  const result = selectFilesToDelete(files, 7);
  assert.equal(result.managedCount, 9);
  assert.equal(result.keptCount, 7);
  assert.deepEqual(
    result.toDelete.map((f) => f.id),
    ['8', '9']
  );

  // When <= keepLast (7), nothing is deleted
  const withinLimit = selectFilesToDelete(files.slice(0, 7), 7);
  assert.equal(withinLimit.toDelete.length, 0);
});
