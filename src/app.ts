import express from 'express';
import type { Env } from './config/env.js';
import type { Db } from './lib/prisma.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';

export interface AppDeps {
  env: Env;
  db: Db;
}

export function createApp(deps: AppDeps) {
  const { db } = deps;
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();

  api.get('/health', async (_req, res) => {
    let database: 'ok' | 'unavailable' = 'ok';
    try {
      await db.$queryRaw`SELECT 1`;
    } catch {
      database = 'unavailable';
    }
    const status = database === 'ok' ? 'ok' : 'degraded';
    res.status(database === 'ok' ? 200 : 503).json({
      success: database === 'ok',
      data: { status, database, uptimeSeconds: Math.round(process.uptime()) },
    });
  });

  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
