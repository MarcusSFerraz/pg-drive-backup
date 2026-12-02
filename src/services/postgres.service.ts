import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { Client } from 'pg';
import { getEnv } from '../config/env.js';

/**
 * Filters discovered database names according to include/exclude lists.
 * When includeDbs is non-empty, only databases in includeDbs are kept.
 */
export function filterDatabases(
  allDbs: string[],
  includeDbs: string[],
  excludeDbs: string[]
): string[] {
  if (includeDbs.length > 0) {
    return allDbs.filter((db) => includeDbs.includes(db));
  }
  return allDbs.filter((db) => !excludeDbs.includes(db));
}

/**
 * Connects to PostgreSQL and lists non-template databases matching configured filters.
 */
export async function listDatabases(): Promise<string[]> {
  const env = getEnv();
  const client = new Client({
    host: env.PG_HOST,
    port: env.PG_PORT,
    user: env.PG_USER,
    password: env.PG_PASSWORD,
    database: 'postgres',
  });

  await client.connect();
  try {
    const res = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname;'
    );
    const allDbs = res.rows.map((r) => r.datname);
    return filterDatabases(allDbs, env.PG_INCLUDE_DBS, env.PG_EXCLUDE_DBS);
  } finally {
    await client.end();
  }
}

/**
 * Streams a plain SQL pg_dump through gzip directly to outputGzPath.
 */
export async function dumpDatabaseGzip(
  dbName: string,
  outputGzPath: string
): Promise<void> {
  const env = getEnv();

  const child = spawn(
    'pg_dump',
    [
      '-h',
      env.PG_HOST,
      '-p',
      String(env.PG_PORT),
      '-U',
      env.PG_USER,
      '-d',
      dbName,
      '-F',
      'p',
      '--no-owner',
      '--no-acl',
    ],
    {
      env: { ...process.env, PGPASSWORD: env.PG_PASSWORD },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let stderrOutput = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderrOutput += chunk.toString('utf8');
  });

  const exitPromise = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });

  try {
    await Promise.all([
      pipeline(child.stdout, zlib.createGzip(), fs.createWriteStream(outputGzPath)),
      exitPromise.then((code) => {
        if (code !== 0) {
          throw new Error(
            `pg_dump falhou para '${dbName}' (código ${code}): ${stderrOutput.trim() || 'sem detalhes'}`
          );
        }
      }),
    ]);
  } catch (err) {
    await fsPromises.rm(outputGzPath, { force: true }).catch(() => {});
    throw err;
  }
}
