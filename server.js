import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import db, { initDatabase } from './server/db.js';
import coreRoutes from './server/routes/coreRoutes.js';
import financeRoutes from './server/routes/financeRoutes.js';

initDatabase();

const app = express();
const portFlagIdx = process.argv.indexOf('--port');
const cliPort = portFlagIdx !== -1 ? Number(process.argv[portFlagIdx + 1]) : NaN;
const PORT = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : Number(process.env.PORT || 4000);

const APK_FILENAME = 'Micro360-Mobile-App.apk';
const EXPECTED_APK_REL_PATH = 'mobile_app/android/app/build/outputs/apk/release/app-release.apk';

function resolveApkArtifact() {
  const candidates = [
    process.env.MICRO360_APK_PATH ? path.resolve(process.env.MICRO360_APK_PATH) : null,
    path.resolve(process.cwd(), 'mobile_app/android/app/build/outputs/apk/release/app-release.apk'),
    path.resolve(process.cwd(), 'mobile_app/android/app/build/outputs/apk/release/Micro360-Mobile-App.apk'),
    path.resolve(process.cwd(), 'mobile_app/Micro360-Mobile-App.apk'),
    path.resolve(process.cwd(), 'releases/Micro360-Mobile-App.apk'),
    path.resolve(process.cwd(), 'public/Micro360-Mobile-App.apk')
  ].filter(Boolean);

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        if (stat.isFile() && stat.size > 0) {
          return {
            path: filePath,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString()
          };
        }
      }
    } catch (_) {
      // ignore unreadable candidate path
    }
  }
  return null;
}

app.use(express.json({ limit: '12mb' }));

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-App-Package');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

function sendHealth(service, res) {
  try {
    const row = db.prepare('SELECT DATABASE() AS database_name').get();
    res.json({ service, status: 'ok', database: row.database_name, port: PORT, timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(503).json({ service, status: 'error', database: 'disconnected', error: error.message });
  }
}

app.get('/health', (_req, res) => sendHealth('Micro360 ERP', res));

app.get('/api/health', (_req, res) => sendHealth('Micro360 ERP API', res));

app.get('/api/download-app/status', (_req, res) => {
  const apk = resolveApkArtifact();
  res.json({
    available: Boolean(apk),
    filename: APK_FILENAME,
    sizeBytes: apk ? apk.sizeBytes : 0,
    updatedAt: apk ? apk.updatedAt : null,
    expectedPath: EXPECTED_APK_REL_PATH,
    buildCommand: 'cd mobile_app/android && ./gradlew assembleRelease',
    windowsBuildCommand: 'cd mobile_app\\android && .\\gradlew.bat assembleRelease'
  });
});

app.get('/api/download-app', (_req, res) => {
  const apk = resolveApkArtifact();
  if (!apk) {
    return res.status(404).json({
      available: false,
      error: 'Micro360-Mobile-App.apk has not been compiled on this server yet.',
      expectedPath: EXPECTED_APK_REL_PATH,
      buildCommand: 'cd mobile_app/android && ./gradlew assembleRelease',
      windowsBuildCommand: 'cd mobile_app\\android && .\\gradlew.bat assembleRelease'
    });
  }

  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${APK_FILENAME}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(apk.path);
});

app.use('/api', coreRoutes);
app.use('/api', financeRoutes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Micro360 ERP running on http://localhost:${PORT} (0.0.0.0:${PORT})`);
  });
}

startServer();
