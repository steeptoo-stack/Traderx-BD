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

const DEFAULT_ALLOWED_ORIGINS = [
  'https://traderx-bd.vercel.app',
  'https://traderx-bd-backend.onrender.com',
];

const VERCEL_PREVIEW_ORIGIN_RE = /^https:\/\/traderx-bd(?:-[a-z0-9-]+)?\.vercel\.app$/i;

function getAllowedCorsOrigins(): Set<string> {
  const origins = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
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
  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:5173');
  }
  return origins;
}

function isOriginAllowed(
  origin: string,
  allowedOrigins: Set<string>,
  allowAnyOrigin: boolean
): boolean {
  if (!origin) return false;
  if (allowAnyOrigin || allowedOrigins.has(origin)) return true;
  return VERCEL_PREVIEW_ORIGIN_RE.test(origin);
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
    const origin =
      typeof req.headers.origin === 'string'
        ? req.headers.origin.trim().replace(/\/+$/, '')
        : '';
    if (isOriginAllowed(origin, allowedOrigins, allowAnyOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', allowAnyOrigin ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Accept');
      res.setHeader('Access-Control-Max-Age', '86400');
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

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[TRADERX BD API Error]', err);
      if (res.headersSent) return;
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}
