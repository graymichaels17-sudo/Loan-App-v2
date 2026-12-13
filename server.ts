import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiRouter } from './server/routes.js';
import { initStore, persistStore } from './server/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  initStore();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Security headers for institutional app protection
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });

  // Origin / custom-header CSRF guard for cookie-authenticated API mutations
  app.use('/api', (req, res, next) => {
    const method = req.method.toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
      const hasCookie = Boolean(req.cookies?.mf_session);
      if (hasCookie && !hasBearer) {
        const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
        const origin = req.headers.origin;
        const requestedWith = req.headers['x-requested-with'];
        if (origin) {
          try {
            const originHost = new URL(origin).host.toLowerCase();
            if (expectedHost && originHost !== expectedHost) {
              res.status(403).json({ error: 'Cross-origin mutation blocked.' });
              return;
            }
          } catch {
            res.status(403).json({ error: 'Invalid request origin.' });
            return;
          }
        } else if (requestedWith !== 'XMLHttpRequest') {
          res.status(403).json({ error: 'Missing required CSRF verification header.' });
          return;
        }
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Persist changes made by API handlers before the response is considered complete.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      res.once('finish', persistStore);
    }
    next();
  });

  app.use('/api', apiRouter);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Microfinance Manager server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
