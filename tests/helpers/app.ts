import type { Response } from 'supertest';
import { createApp, type AppDeps } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { testDatabaseUrl, useTestDb } from './db.js';

export const TEST_ORIGIN = 'http://localhost:5173';

export function testEnv(overrides: Record<string, string> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    COOKIE_SECURE: 'false',
    CORS_ORIGINS: TEST_ORIGIN,
    ...overrides,
  });
}

/** Builds the app against the shared test database. Call at the top of a describe block. */
export function useTestApp(extra: Partial<Omit<AppDeps, 'env' | 'db'>> = {}) {
  const db = useTestDb();
  const env = testEnv();
  const app = createApp({ env, db, ...extra });
  return { app, db, env };
}

/** Extracts the raw refresh token value from a Set-Cookie header. */
export function refreshCookieFrom(res: Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown;
  const cookies = Array.isArray(header) ? (header as string[]) : typeof header === 'string' ? [header] : [];
  const match = cookies.map((c) => /^refresh_token=([^;]*)/.exec(c)).find(Boolean);
  return match?.[1] || undefined;
}
