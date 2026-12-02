import express from 'express';
import { db, getDatabaseRuntimeInfo, initDatabase } from './db.ts';
import { publicAndUserRouter } from './routes/publicAndUserRoutes.ts';
import { adminRouter } from './routes/adminRoutes.ts';

let dbInitPromise: Promise<void> | null = null;

export async function ensureDatabaseInitialized(): Promise<void> {
  if (!dbInitPromise) {
    dbInitPromise = initDatabase().catch((err) => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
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

export function isOriginAllowedForRequest(
  origin: string,
  req: express.Request,
  allowedOrigins: Set<string>
): boolean {
  if (!origin) return false;
  if (allowedOrigins.has(origin) || VERCEL_PREVIEW_ORIGIN_RE.test(origin)) {
    return true;
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req.headers.host || '').trim();
  if (host) {
    const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const proto = xfProto || (req.secure ? 'https' : 'http');
    if (origin === `${proto}://${host}` || origin === `https://${host}` || origin === `http://${host}`) {
      return true;
    }
  }
  return false;
}

export function createApiApp() {
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16)
  ) {
    console.warn(
      '[TRADERX BD] WARNING: SESSION_SECRET is not set (min 16 chars). Access tokens will re-mint from persistent DB sessions on restart.'
    );
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  const allowedOrigins = getAllowedCorsOrigins();

  app.use((req, res, next) => {
    const origin =
      typeof req.headers.origin === 'string'
        ? req.headers.origin.trim().replace(/\/+$/, '')
        : '';
    if (isOriginAllowedForRequest(origin, req, allowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,Accept,X-Requested-With'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', (_req, _res, next) => {
    ensureDatabaseInitialized()
      .then(() => next())
      .catch(next);
  });

  app.get('/api/health', async (_req, res) => {
    const runtime = getDatabaseRuntimeInfo();
    try {
      const row = await db.get<{ ok: number }>('SELECT 1 as ok');
      res.json({
        status: row?.ok === 1 ? 'ok' : 'degraded',
        service: 'TRADERX BD',
        database: row?.ok === 1 ? 'connected' : 'unavailable',
        databaseEngine: runtime.engine,
      });
    } catch {
      res.status(500).json({
        status: 'error',
        service: 'TRADERX BD',
        database: 'error',
        databaseEngine: runtime.engine,
      });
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
