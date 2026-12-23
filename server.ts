import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiRouter } from './server/routes.js';
import { initDatabase, DB_PATH, runDailyBackupIfNeeded } from './server/db.js';
import { runMonthlyEclAutoPostIfDue } from './server/models/reports.js';
import * as accounting from './server/models/accounting.js';
import { initStore, persistStore } from './server/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const dbEngine = await initDatabase();
  initStore(true);
  console.log(`Database ready (${dbEngine}) at ${DB_PATH}`);
  const initialReversals = accounting.runDueAutoReversals();
  if (initialReversals.processed.length) {
    persistStore();
    console.log(`Processed ${initialReversals.processed.length} scheduled journal reversal(s)`);
  }
  for (const failure of initialReversals.failures) {
    console.error(`Scheduled reversal for JE-${failure.journal_id} failed: ${failure.error}`);
  }
  try {
    const initialBackup = runDailyBackupIfNeeded(30);
    if (initialBackup) console.log(`Daily backup created at ${initialBackup}`);
    if (runMonthlyEclAutoPostIfDue()) {
      persistStore();
      console.log('Auto-posted prior month IFRS 9 ECL adjustment');
    }
    const reversals = accounting.runDueAutoReversals();
    if (reversals.processed.length) {
      persistStore();
      console.log(`Processed ${reversals.processed.length} scheduled journal reversal(s)`);
    }
    for (const failure of reversals.failures) {
      console.error(`Scheduled reversal for JE-${failure.journal_id} failed: ${failure.error}`);
    }
  } catch (err) {
    console.warn('Initial daily backup skipped:', err);
  }
  const backupTimer = setInterval(() => {
    try {
      persistStore();
      const created = runDailyBackupIfNeeded(30);
      if (created) console.log(`Daily backup created at ${created}`);
      if (runMonthlyEclAutoPostIfDue()) {
        persistStore();
        console.log('Auto-posted prior month IFRS 9 ECL adjustment');
      }
    } catch (err) {
      console.warn('Scheduled daily backup failed:', err);
    }
  }, 60 * 60 * 1000);
  backupTimer.unref();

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

  // Automatically persist every successful API mutation to SQLite
  app.use('/api', (req, res, next) => {
    const method = req.method.toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          try {
            persistStore();
          } catch (err) {
            console.error('Failed persisting store to SQLite:', err);
          }
        }
      });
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
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Microfinance Manager server listening on http://0.0.0.0:${port}`);
  });

  const gracefulFlush = () => {
    try {
      persistStore();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on('SIGINT', gracefulFlush);
  process.on('SIGTERM', gracefulFlush);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
