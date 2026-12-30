import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createApiApp } from './server/apiApp.ts';
import { attachCollabWebSocket } from './server/collabHub.ts';
import { setDefaultMongoStore } from './server/mongoStore.ts';
import { initMongoRuntime, isProductionRuntime } from './server/testMongo.ts';

const parsedPort = Number(process.env.PORT);
const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

async function startServer() {
  const production = isProductionRuntime();
  const mongoRuntime = await initMongoRuntime();
  setDefaultMongoStore(mongoRuntime.store);

  const app = createApiApp({ store: mongoRuntime.store });
  const httpServer = http.createServer(app);
  attachCollabWebSocket(httpServer);

  if (!production) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (path.basename(filePath) === 'sw.js') {
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Service-Worker-Allowed', '/');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    httpServer.close(() => {
      void mongoRuntime.close().finally(() => {
        process.exit(0);
      });
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Server running on http://0.0.0.0:${PORT} (${production ? 'production' : 'development'})`,
    );
  });
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
