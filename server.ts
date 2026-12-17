import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfigFile {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseWebApiKey(): string {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfigFile;
      return parsed.apiKey || '';
    }
  } catch {
    // Fallback handled cleanly
  }
  return process.env.FIREBASE_WEB_API_KEY || '';
}

const FIREBASE_WEB_API_KEY = loadFirebaseWebApiKey();

interface AuthenticatedRequest extends Request {
  authUid?: string;
  authEmail?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 4096) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  if (!FIREBASE_WEB_API_KEY) {
    res.status(500).json({ error: 'Firebase configuration missing on server.' });
    return;
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const data = (await verifyRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) {
      res.status(401).json({ error: 'Unable to verify user identity.' });
      return;
    }

    req.authUid = user.localId;
    req.authEmail = user.email;
    next();
  } catch {
    res.status(502).json({ error: 'Unable to verify authentication at this time.' });
  }
}

function getZegoAlgorithm(secretBytesLen: number): string {
  if (secretBytesLen === 16) return 'aes-128-cbc';
  if (secretBytesLen === 24) return 'aes-192-cbc';
  if (secretBytesLen === 32) return 'aes-256-cbc';
  throw new Error('ZEGO_SERVER_SECRET must be 16, 24, or 32 bytes long.');
}

function makeRandomIv(): string {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(16);
  let iv = '';
  for (let i = 0; i < 16; i += 1) {
    iv += chars[bytes[i] % chars.length];
  }
  return iv;
}

function generateZegoToken04(
  appId: number,
  userId: string,
  secret: string,
  effectiveTimeInSeconds: number,
  payload = ''
): string {
  if (!appId || !Number.isFinite(appId)) {
    throw new Error('Invalid ZEGO_APP_ID.');
  }
  if (!userId) {
    throw new Error('userId is required.');
  }
  const secretBuf = Buffer.from(secret, 'utf8');
  const algorithm = getZegoAlgorithm(secretBuf.length);

  const createTime = Math.floor(Date.now() / 1000);
  const expireTime = createTime + effectiveTimeInSeconds;
  const nonce = crypto.randomInt(1, 2147483647);

  const tokenInfo = {
    app_id: appId,
    user_id: userId,
    nonce,
    ctime: createTime,
    expire: expireTime,
    payload,
  };

  const plaintext = JSON.stringify(tokenInfo);
  const ivStr = makeRandomIv();
  const ivBuf = Buffer.from(ivStr, 'utf8');

  const cipher = crypto.createCipheriv(algorithm, secretBuf, ivBuf);
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);

  const b1 = Buffer.alloc(8);
  b1.writeBigInt64BE(BigInt(expireTime), 0);

  const b2 = Buffer.alloc(2);
  b2.writeUInt16BE(ivBuf.length, 0);

  const b3 = Buffer.alloc(2);
  b3.writeUInt16BE(encrypted.length, 0);

  const packed = Buffer.concat([b1, b2, ivBuf, b3, encrypted]);
  return `04${packed.toString('base64')}`;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const configuredAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = (req.headers.origin || '').trim();
    const isAllowedNativeOrAppOrigin =
      origin === 'https://localhost' ||
      origin === 'http://localhost' ||
      origin === 'capacitor://localhost' ||
      origin === 'https://kodaxapp.ai.studio' ||
      /^https:\/\/[a-z0-9.-]+\.ai\.studio$/i.test(origin) ||
      /^https:\/\/[a-z0-9-]+--[a-z0-9-]+\.run\.app$/i.test(origin) ||
      /^https:\/\/[a-z0-9.-]+\.run\.app$/i.test(origin) ||
      (configuredAppUrl !== '' && origin === configuredAppUrl);

    if (origin && isAllowedNativeOrAppOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/config/status', (_req: Request, res: Response) => {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
    const uploadPreset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();

    const zegoAppId = Number((process.env.ZEGO_APP_ID || '').trim());
    const zegoSecret = (process.env.ZEGO_SERVER_SECRET || '').trim();

    res.json({
      cloudinary: {
        configured: Boolean(cloudName && ((apiKey && apiSecret) || uploadPreset)),
        cloudName,
        signed: Boolean(cloudName && apiKey && apiSecret),
        hasPreset: Boolean(uploadPreset),
      },
      zegocloud: {
        configured: Boolean(zegoAppId > 0 && zegoSecret.length >= 16),
        appId: zegoAppId > 0 ? zegoAppId : null,
      },
    });
  });

  app.post('/api/cloudinary/sign', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
    const uploadPreset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();

    if (!cloudName) {
      res.status(503).json({
        error: 'Media upload service is currently unavailable.',
      });
      return;
    }

    const body = (req.body || {}) as { folder?: unknown; resourceType?: unknown };
    const allowedFolders = new Set(['kodax/posts', 'kodax/profiles', 'kodax/chats']);
    const folder =
      typeof body.folder === 'string' && allowedFolders.has(body.folder)
        ? body.folder
        : 'kodax/posts';
    const resourceType =
      body.resourceType === 'image' || body.resourceType === 'video' ? body.resourceType : 'auto';

    if (apiKey && apiSecret) {
      const timestamp = Math.floor(Date.now() / 1000);
      const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
      const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

      res.json({
        mode: 'signed',
        cloudName,
        apiKey,
        timestamp,
        signature,
        folder,
        resourceType,
      });
      return;
    }

    if (uploadPreset) {
      res.json({
        mode: 'unsigned',
        cloudName,
        uploadPreset,
        folder,
        resourceType,
      });
      return;
    }

    res.status(503).json({
      error: 'Media upload service configuration is incomplete.',
    });
  });

  app.post('/api/zego/token', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const appId = Number((process.env.ZEGO_APP_ID || '').trim());
    const serverSecret = (process.env.ZEGO_SERVER_SECRET || '').trim();

    if (!appId || !serverSecret) {
      res.status(503).json({
        error: 'Live video service is currently unavailable.',
      });
      return;
    }

    const body = (req.body || {}) as { roomId?: unknown; role?: unknown };
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    if (!roomId || !/^[a-zA-Z0-9_\-]{1,64}$/.test(roomId)) {
      res.status(400).json({ error: 'Invalid live room ID.' });
      return;
    }

    const role = body.role === 'host' ? 'host' : 'audience';
    const uid = req.authUid || '';
    if (!uid) {
      res.status(401).json({ error: 'Authenticated user required.' });
      return;
    }

    try {
      const payload = JSON.stringify({
        room_id: roomId,
        privilege: {
          1: 1, // loginRoom
          2: role === 'host' ? 1 : 0, // publishStream
        },
        stream_id_list: null,
      });
      const token = generateZegoToken04(appId, uid, serverSecret, 7200, payload);
      res.json({
        appId,
        token,
        roomId,
        userId: uid,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to start live session.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Kodax server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
