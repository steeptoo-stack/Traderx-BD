import express from 'express';
import { db, initDatabase } from './db.ts';
import { publicAndUserRouter } from './routes/publicAndUserRoutes.ts';
import { adminRouter } from './routes/adminRoutes.ts';

let dbInitialized = false;

export function ensureDatabaseInitialized() {
  if (!dbInitialized) {
    initDatabase();
    dbInitialized = true;
  }
}

function getAllowedCorsOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = process.env.CORS_ORIGINS || '';
  for (const item of rawList.split(',')) {
    const trimmed = item.trim().replace(/\/+$/, '');
    if (trimmed) origins.add(trimmed);
  }
  if (process.env.APP_URL) {
    const appOrigin = process.env.APP_URL.trim().replace(/\/+$/, '');
    if (appOrigin && appOrigin !== 'MY_APP_URL') {
      origins.add(appOrigin);
    }
  }
  return origins;
}

export function createApiApp() {
  ensureDatabaseInitialized();

  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16)
  ) {
    console.warn(
      '[TRADERX BD] WARNING: SESSION_SECRET is not set (min 16 chars). Tokens will invalidate on restart or across serverless instances.'
    );
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  const allowedOrigins = getAllowedCorsOrigins();
  const allowAnyOrigin = allowedOrigins.has('*');

  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && (allowAnyOrigin || allowedOrigins.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', allowAnyOrigin ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    try {
      const row = db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
      res.json({
        status: row?.ok === 1 ? 'ok' : 'degraded',
        service: 'TRADERX BD',
        database: row?.ok === 1 ? 'connected' : 'unavailable',
      });
    } catch {
      res.status(500).json({ status: 'error', service: 'TRADERX BD', database: 'error' });
    }
  });

  app.use('/api', publicAndUserRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
