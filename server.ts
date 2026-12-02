import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import { createApiApp, ensureDatabaseInitialized } from './src/server/app.ts';
import { db, getDatabaseRuntimeInfo } from './src/server/db.ts';
import { marketEngine } from './src/server/market.ts';

async function startServer() {
  await ensureDatabaseInitialized();
  const runtime = getDatabaseRuntimeInfo();
  console.log(
    `[TRADERX BD] Database initialized (${runtime.engine}${
      runtime.engine === 'postgresql'
        ? `, ${runtime.pooled ? 'pooled' : 'direct'}, ${runtime.sslEnabled ? 'SSL' : 'non-SSL'}`
        : `, ${runtime.sqlitePath}`
    })`
  );

  const app = createApiApp();

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  marketEngine.attachWebSocketServer(wss);
  await marketEngine.start();

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtml);
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          status: 'ok',
          service: 'TRADERX BD API',
          health: '/api/health',
        });
      });
    }
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TRADERX BD server running on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[TRADERX BD] Received ${signal}. Flushing pending market data...`);
    try {
      await marketEngine.stopAndFlush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.getPgPool()?.end().catch(() => {});
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => void gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start TRADERX BD server:', err);
  process.exit(1);
});
