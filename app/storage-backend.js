/**
 * Storage abstraction — LocalBackend (fs) or S3Backend (MinIO / AWS S3).
 *
 * When S3_ENABLED=false (default), every method is a thin fs wrapper.
 * When S3_ENABLED=true, files are stored in S3 and local disk is staging only.
 *
 * Usage:
 *   import { createStorage } from "./storage-backend.js";
 *   const storage = await createStorage();
 *   await storage.put("users/abc/outputs/data.csv.gz", "/tmp/data.csv.gz");
 */

import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";
import {
  STORAGE_ROOT,
  S3_ENABLED,
  S3_ENDPOINT,
  S3_ACCESS_KEY,
  S3_SECRET_KEY,
  S3_BUCKET,
  S3_REGION,
  S3_FORCE_PATH_STYLE,
  S3_SIGNED_URL_EXPIRY,
} from "./config.js";

// ── Shared helpers ───────────────────────────────────────────────────────────

const MIME_MAP = {
  ".gz": "application/gzip",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".nc": "application/x-netcdf",
  ".nc4": "application/x-netcdf",
  ".hdf": "application/x-hdf",
  ".hdf5": "application/x-hdf5",
  ".h5": "application/x-hdf5",
  ".grib": "application/x-grib",
  ".grib2": "application/x-grib2",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".geojson": "application/geo+json",
  ".py": "text/x-python",
  ".md": "text/markdown",
  ".txt": "text/plain",
};

function guessMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] || "application/octet-stream";
}

// ── LocalBackend ─────────────────────────────────────────────────────────────

class LocalBackend {
  constructor(storageRoot) {
    this._root = storageRoot;
  }

  get isS3() { return false; }

  toKey(absolutePath) {
    return path.relative(this._root, absolutePath);
  }

  toPath(key) {
    return path.join(this._root, key);
  }

  async put(key, localPath) {
    const dest = this.toPath(key);
    if (path.resolve(localPath) === path.resolve(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(localPath, dest);
  }

  async putBuffer(key, buffer, _contentType) {
    const dest = this.toPath(key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
  }

  async get(key) {
    return fs.createReadStream(this.toPath(key));
  }

  async getRange(key, start, end) {
    return fs.createReadStream(this.toPath(key), { start, end });
  }

  async exists(key) {
    return fs.existsSync(this.toPath(key));
  }

  async stat(key) {
    try {
      const s = fs.statSync(this.toPath(key));
      return { size: s.size, lastModified: s.mtime, contentType: guessMime(key) };
    } catch { return null; }
  }

  async list(prefix) {
    const dir = this.toPath(prefix);
    if (!fs.existsSync(dir)) return [];
    const results = [];
    // Recursive walk to match S3Backend's Prefix-based listing
    function walk(currentDir, currentPrefix) {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const e of entries) {
        const entryKey = currentPrefix ? `${currentPrefix}/${e.name}` : e.name;
        const entryPath = path.join(currentDir, e.name);
        if (e.isDirectory()) {
          walk(entryPath, entryKey);
        } else if (e.isFile()) {
          try {
            const s = fs.statSync(entryPath);
            results.push({
              key: entryKey,
              size: s.size,
              lastModified: s.mtime,
            });
          } catch { /* skip unreadable */ }
        }
      }
    }
    walk(dir, prefix);
    return results;
  }

  async delete(key) {
    try { fs.unlinkSync(this.toPath(key)); } catch { /* already gone */ }
  }

  async deletePrefix(prefix) {
    const dir = this.toPath(prefix);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ok */ }
  }

  async getSignedUrl(_key, _expiry) {
    return null;
  }
}

// ── S3Backend ────────────────────────────────────────────────────────────────

class S3Backend {
  constructor(sdk, client, bucket, storageRoot) {
    this._sdk = sdk;
    this._client = client;
    this._bucket = bucket;
    this._root = storageRoot;
  }

  get isS3() { return true; }

  toKey(absolutePath) {
    return path.relative(this._root, absolutePath).split(path.sep).join("/");
  }

  toPath(key) {
    return path.join(this._root, ...key.split("/"));
  }

  async put(key, localPath) {
    const { Upload } = this._sdk;
    const stream = fs.createReadStream(localPath);
    const upload = new Upload({
      client: this._client,
      params: {
        Bucket: this._bucket,
        Key: key,
        Body: stream,
        ContentType: guessMime(localPath),
      },
      queueSize: 4,
      partSize: 10 * 1024 * 1024,
    });
    await upload.done();
  }

  async putBuffer(key, buffer, contentType) {
    const { PutObjectCommand } = this._sdk;
    await this._client.send(new PutObjectCommand({
      Bucket: this._bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType || "application/octet-stream",
    }));
  }

  async get(key) {
    const { GetObjectCommand } = this._sdk;
    const resp = await this._client.send(new GetObjectCommand({
      Bucket: this._bucket,
      Key: key,
    }));
    return resp.Body;
  }

  async getRange(key, start, end) {
    const { GetObjectCommand } = this._sdk;
    const resp = await this._client.send(new GetObjectCommand({
      Bucket: this._bucket,
      Key: key,
      Range: `bytes=${start}-${end}`,
    }));
    return resp.Body;
  }

  async exists(key) {
    try {
      const { HeadObjectCommand } = this._sdk;
      await this._client.send(new HeadObjectCommand({
        Bucket: this._bucket,
        Key: key,
      }));
      return true;
    } catch (err) {
      if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) return false;
      throw err;
    }
  }

  async stat(key) {
    try {
      const { HeadObjectCommand } = this._sdk;
      const resp = await this._client.send(new HeadObjectCommand({
        Bucket: this._bucket,
        Key: key,
      }));
      return {
        size: resp.ContentLength,
        lastModified: resp.LastModified,
        contentType: resp.ContentType,
      };
    } catch (err) {
      if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }

  async list(prefix) {
    const { ListObjectsV2Command } = this._sdk;
    const results = [];
    let continuationToken;
    do {
      const resp = await this._client.send(new ListObjectsV2Command({
        Bucket: this._bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }));
      for (const obj of resp.Contents || []) {
        results.push({
          key: obj.Key,
          size: obj.Size,
          lastModified: obj.LastModified,
        });
      }
      continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
    } while (continuationToken);
    return results;
  }

  async delete(key) {
    const { DeleteObjectCommand } = this._sdk;
    await this._client.send(new DeleteObjectCommand({
      Bucket: this._bucket,
      Key: key,
    }));
  }

  async deletePrefix(prefix) {
    const objects = await this.list(prefix);
    if (objects.length === 0) return;
    const { DeleteObjectsCommand } = this._sdk;
    const batches = [];
    for (let i = 0; i < objects.length; i += 1000) {
      batches.push(objects.slice(i, i + 1000));
    }
    for (const batch of batches) {
      await this._client.send(new DeleteObjectsCommand({
        Bucket: this._bucket,
        Delete: { Objects: batch.map(o => ({ Key: o.key })) },
      }));
    }
  }

  async getSignedUrl(key, expiresIn) {
    const { GetObjectCommand } = this._sdk;
    const { getSignedUrl } = this._sdk;
    const command = new GetObjectCommand({ Bucket: this._bucket, Key: key });
    return getSignedUrl(this._client, command, { expiresIn: expiresIn || S3_SIGNED_URL_EXPIRY });
  }
}

// ── S3 client accessor (for multer-s3 direct streaming) ─────────────────────

let _s3Client = null;
export function getS3Client() { return _s3Client; }
export function getS3Bucket() { return S3_BUCKET; }

// ── Factory ──────────────────────────────────────────────────────────────────

export async function createStorage() {
  if (!S3_ENABLED) {
    return new LocalBackend(STORAGE_ROOT);
  }

  if (!S3_ENDPOINT || !S3_ACCESS_KEY || !S3_SECRET_KEY) {
    throw new Error(
      "[FATAL] S3_ENABLED=true but S3_ENDPOINT, S3_ACCESS_KEY, or S3_SECRET_KEY is missing."
    );
  }

  const [clientMod, libMod, presignerMod] = await Promise.all([
    import("@aws-sdk/client-s3"),
    import("@aws-sdk/lib-storage"),
    import("@aws-sdk/s3-request-presigner"),
  ]);

  const sdk = { ...clientMod, ...libMod, ...presignerMod };

  const client = new sdk.S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    forcePathStyle: S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: S3_ACCESS_KEY,
      secretAccessKey: S3_SECRET_KEY,
    },
  });

  _s3Client = client;
  console.log(`[S3] Connected to ${S3_ENDPOINT} bucket=${S3_BUCKET} region=${S3_REGION}`);
  return new S3Backend(sdk, client, S3_BUCKET, STORAGE_ROOT);
}
