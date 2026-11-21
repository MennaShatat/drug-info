// Starts a throwaway PostgreSQL (embedded-postgres, no system install needed),
// applies the real Prisma migrations, and hands the URL to tests via inject().
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      srv.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

export default async function setup(project: TestProject) {
  // Fixed dir, wiped at the start of every run: on Windows the previous run's files can
  // stay locked for a while after postgres stops, so cleanup at the end is unreliable.
  const dir = path.resolve('node_modules/.cache/test-postgres');
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  mkdirSync(path.dirname(dir), { recursive: true });
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    // We delete the temp dir ourselves (with retries); the library's own cleanup hits EBUSY on Windows.
    persistent: true,
    // Without this, Windows picks WIN1252 and Arabic text cannot be stored.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase('dia_test');

  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/dia_test`;
  const env = { ...process.env, DATABASE_URL: url };
  execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });

  // Fail fast if schema.prisma changed without a matching migration.
  try {
    execSync('npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code', { env, stdio: 'pipe' });
  } catch (error) {
    const out = String((error as { stdout?: Buffer }).stdout ?? '');
    await pg.stop();
    throw new Error(`Migrations are out of sync with prisma/schema.prisma. Create a migration.\n${out}`);
  }

  project.provide('databaseUrl', url);

  return async () => {
    await pg.stop();
  };
}
