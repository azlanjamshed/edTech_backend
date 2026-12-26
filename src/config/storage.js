const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { env } = require('./env');

const LOCAL_STORAGE_ROOT = path.resolve(__dirname, '../../storage');
const LOCAL_PUBLIC_DIR = path.join(LOCAL_STORAGE_ROOT, 'public');
const LOCAL_PRIVATE_DIR = path.join(LOCAL_STORAGE_ROOT, 'private');

const ensureLocalDirs = () => {
  fs.mkdirSync(path.join(LOCAL_PUBLIC_DIR, 'thumbnails'), { recursive: true });
  fs.mkdirSync(path.join(LOCAL_PUBLIC_DIR, 'previews'), { recursive: true });
  fs.mkdirSync(path.join(LOCAL_PRIVATE_DIR, 'pdfs'), { recursive: true });
};

if (env.STORAGE_MODE === 'LOCAL') {
  ensureLocalDirs();
}

const s3Client =
  env.STORAGE_MODE === 'S3'
    ? new S3Client({
        region: env.STORAGE_REGION || 'auto',
        endpoint: env.STORAGE_ENDPOINT,
        credentials: {
          accessKeyId: env.STORAGE_ACCESS_KEY,
          secretAccessKey: env.STORAGE_SECRET_KEY,
        },
        forcePathStyle: true,
      })
    : null;

const signingSecret = env.STORAGE_SIGNING_SECRET || env.JWT_SECRET;

const sanitizeFileName = (originalName = 'file') => {
  const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const base = path
    .basename(originalName, path.extname(originalName))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
  return `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${base || 'asset'}${ext}`;
};

const safeResolveLocal = (baseDir, key) => {
  const normalized = path.normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(baseDir, normalized);
  if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
    throw new Error('Invalid storage key');
  }
  return resolved;
};

/**
 * Upload a public asset (thumbnail or watermarked preview PDF).
 * Returns { key, url }.
 */
const uploadPublicFile = async ({ buffer, originalName, contentType, folder = 'thumbnails' }) => {
  const fileName = sanitizeFileName(originalName);
  const key = `${folder}/${fileName}`;

  if (env.STORAGE_MODE === 'S3') {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: env.STORAGE_BUCKET_PUBLIC,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      })
    );
    const baseUrl = env.STORAGE_PUBLIC_URL
      ? env.STORAGE_PUBLIC_URL.replace(/\/$/, '')
      : `${env.STORAGE_ENDPOINT.replace(/\/$/, '')}/${env.STORAGE_BUCKET_PUBLIC}`;
    return { key, url: `${baseUrl}/${key}` };
  }

  ensureLocalDirs();
  const targetPath = safeResolveLocal(LOCAL_PUBLIC_DIR, key);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);
  const baseUrl = env.PUBLIC_ASSET_BASE_URL.replace(/\/$/, '');
  return { key, url: `${baseUrl}/assets/${key}` };
};

/**
 * Upload a paid full PDF to PRIVATE storage. Never publicly accessible.
 * Returns { key }.
 */
const uploadPrivatePdf = async ({ buffer, originalName, contentType = 'application/pdf' }) => {
  const fileName = sanitizeFileName(originalName.endsWith('.pdf') ? originalName : `${originalName}.pdf`);
  const key = `pdfs/${fileName}`;

  if (env.STORAGE_MODE === 'S3') {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: env.STORAGE_BUCKET_PRIVATE,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return { key };
  }

  ensureLocalDirs();
  const targetPath = safeResolveLocal(LOCAL_PRIVATE_DIR, key);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);
  return { key };
};

const createLocalSignature = ({ key, userId, expiresAt, fileName }) => {
  const payload = `${key}|${userId}|${expiresAt}|${fileName}`;
  return crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
};

/**
 * Verify a local signed URL signature and expiry in constant time.
 */
const verifyLocalSignature = ({ key, userId, expiresAt, fileName, signature }) => {
  if (!key || !userId || !expiresAt || !signature) return false;
  const expNum = Number(expiresAt);
  if (!Number.isFinite(expNum) || Date.now() > expNum) return false;

  const expected = createLocalSignature({ key, userId, expiresAt: String(expNum), fileName: fileName || '' });
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

/**
 * Generate a short-lived Pre-Signed URL (default 5 minutes = 300 seconds) for a private PDF.
 */
const getSignedPdfUrl = async ({ key, userId, downloadFileName = 'notes.pdf', expiresInSeconds = 300 }) => {
  const safeName = downloadFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const expiresAtIso = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

  if (env.STORAGE_MODE === 'S3') {
    const command = new GetObjectCommand({
      Bucket: env.STORAGE_BUCKET_PRIVATE,
      Key: key,
      ResponseContentDisposition: `inline; filename="${safeName}"`,
      ResponseContentType: 'application/pdf',
    });
    const url = await getSignedUrl(s3Client, command, { expiresIn: expiresInSeconds });
    return { url, expiresAt: expiresAtIso, expiresInSeconds };
  }

  const expiresAtMs = String(Date.now() + expiresInSeconds * 1000);
  const sig = createLocalSignature({ key, userId, expiresAt: expiresAtMs, fileName: safeName });
  const params = new URLSearchParams({
    key,
    uid: userId,
    exp: expiresAtMs,
    name: safeName,
    sig,
  });
  const baseUrl = env.PUBLIC_ASSET_BASE_URL.replace(/\/$/, '');
  return {
    url: `${baseUrl}/api/v1/downloads/file?${params.toString()}`,
    expiresAt: expiresAtIso,
    expiresInSeconds,
  };
};

const getLocalPrivateFilePath = (key) => safeResolveLocal(LOCAL_PRIVATE_DIR, key);

const deletePrivateObject = async (key) => {
  if (!key) return;
  if (env.STORAGE_MODE === 'S3') {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: env.STORAGE_BUCKET_PRIVATE,
        Key: key,
      })
    );
    return;
  }
  const target = safeResolveLocal(LOCAL_PRIVATE_DIR, key);
  if (fs.existsSync(target)) {
    await fsp.unlink(target);
  }
};

module.exports = {
  LOCAL_PUBLIC_DIR,
  LOCAL_PRIVATE_DIR,
  uploadPublicFile,
  uploadPrivatePdf,
  getSignedPdfUrl,
  verifyLocalSignature,
  getLocalPrivateFilePath,
  deletePrivateObject,
};
