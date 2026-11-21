import cookieParser from 'cookie-parser';
import express from 'express';
import type { Env } from './config/env.js';
import type { Db } from './lib/prisma.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { usersRouter } from './modules/users/users.routes.js';

export interface AppDeps {
  env: Env;
  db: Db;
}

export function createApp(deps: AppDeps) {
  const { env, db } = deps;
  const auth = new AuthService(db, env);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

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

  api.use('/auth', authRouter({ env, db, auth }));
  api.use('/users', usersRouter({ db, accessTokens: auth.accessTokens }));

  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
