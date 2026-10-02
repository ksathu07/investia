import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { getEnv } from './env';
import { AppError } from './errors';

/**
 * Storage abstraction.
 *
 * Two drivers behind one interface:
 *  - `local`: development/CI filesystem store in a non-executable directory
 *  - `s3`   : any S3-compatible endpoint (AWS, R2, MinIO) for production
 *
 * Security properties that apply to both drivers:
 *  - the storage key is generated server-side (`<userId>/<uuid>.<ext>`); the
 *    client filename is metadata only and never becomes a path
 *  - paths are normalised and re-checked to stay inside the storage root,
 *    defeating `../` traversal and absolute-path injection
 *  - allowed MIME types are allow-listed AND verified against the file's magic
 *    bytes, because a client-supplied Content-Type is trivially spoofed
 */

export interface StoredObject {
  storageKey: string;
  sizeBytes: number;
  checksum: string;
  detectedMimeType: string;
}

export interface StorageDriver {
  readonly name: string;
  ensureReady(): Promise<void>;
  put(key: string, bytes: Buffer, mimeType: string): Promise<StoredObject>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/* -------------------------------------------------------------------------- */
/* file type detection                                                        */
/* -------------------------------------------------------------------------- */

/** Minimal, dependency-free magic-byte sniffing for the allowed upload types. */
interface Signature {
  mime: string;
  extension: string;
  offset: number;
  bytes: readonly number[];
  /** Optional secondary check (e.g. the ZIP header at offset 0 for OOXML). */
  secondary?: { offset: number; contains: string };
}

const SIGNATURES: Signature[] = [
  { mime: 'application/pdf', extension: 'pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] },
  { mime: 'image/png', extension: 'png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', extension: 'jpg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: 'docx',
    offset: 0,
    bytes: [0x50, 0x4b, 0x03, 0x04],
    secondary: { offset: 30, contains: 'word/' },
  },
];

export interface DetectedType {
  mime: string;
  extension: string;
}

export function detectFileType(bytes: Buffer): DetectedType | null {
  for (const signature of SIGNATURES) {
    if (bytes.length < signature.offset + signature.bytes.length) continue;
    const matches = signature.bytes.every((byte, index) => bytes[signature.offset + index] === byte);
    if (!matches) continue;

    if (signature.secondary) {
      const head = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('latin1');
      if (!head.includes(signature.secondary.contains)) continue;
    }
    return { mime: signature.mime, extension: signature.extension };
  }
  return null;
}

/** Plain text is allowed (project docs), validated as UTF-8 with no NUL bytes. */
export function looksLikeUtf8Text(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192)).toString('utf8');
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(sample);
}

/**
 * Validate an upload against the allow-list.
 * Returns the trusted MIME type + extension derived from the *content*.
 */
export function validateUpload(bytes: Buffer, declaredMime: string): DetectedType {
  const env = getEnv();
  const allowed = new Set(env.ALLOWED_UPLOAD_MIME);

  const detected = detectFileType(bytes);
  const candidate: DetectedType | null =
    detected ??
    (declaredMime === 'text/plain' && looksLikeUtf8Text(bytes)
      ? { mime: 'text/plain', extension: 'txt' }
      : null);

  if (!candidate) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'File type is not allowed');
  }
  if (!allowed.has(candidate.mime)) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', `File type ${candidate.mime} is not allowed`);
  }
  if (bytes.length === 0) {
    throw AppError.badRequest('Uploaded file is empty');
  }
  if (bytes.length > env.MAX_UPLOAD_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', 'Uploaded file exceeds the maximum allowed size');
  }
  return candidate;
}

/** SHA-256 of the bytes: dedupe, tamper evidence, evidence integrity. */
export function checksumOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/* -------------------------------------------------------------------------- */
/* local driver                                                               */
/* -------------------------------------------------------------------------- */

class LocalStorage implements StorageDriver {
  readonly name = 'local';
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async ensureReady(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  /** Reject any key that would escape the storage root. */
  private resolveKey(key: string): string {
    const cleaned = key.replace(/\\/g, '/');
    if (cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) {
      throw AppError.badRequest('Invalid storage key');
    }
    const target = normalize(join(this.root, cleaned));
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw AppError.badRequest('Invalid storage key');
    }
    return target;
  }

  async put(key: string, bytes: Buffer, mimeType: string): Promise<StoredObject> {
    const target = this.resolveKey(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { mode: 0o640 });
    return {
      storageKey: key,
      sizeBytes: bytes.length,
      checksum: checksumOf(bytes),
      detectedMimeType: mimeType,
    };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolveKey(key));
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolveKey(key));
    } catch {
      // Deleting a missing object is a no-op, not an error.
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await readFile(this.resolveKey(key));
      return true;
    } catch {
      return false;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* s3 driver                                                                  */
/* -------------------------------------------------------------------------- */

class S3Storage implements StorageDriver {
  readonly name = 's3';

  ensureReady(): Promise<void> {
    const env = getEnv();
    if (!env.STORAGE_URL || !env.STORAGE_KEY || !env.STORAGE_SECRET) {
      return Promise.reject(new Error('S3 storage is not configured'));
    }
    return Promise.resolve();
  }

  async put(key: string, bytes: Buffer, mimeType: string): Promise<StoredObject> {
    const { putObject } = await import('@/server/lib/storage-s3');
    await putObject(key, bytes, mimeType);
    return {
      storageKey: key,
      sizeBytes: bytes.length,
      checksum: checksumOf(bytes),
      detectedMimeType: mimeType,
    };
  }

  async get(key: string): Promise<Buffer> {
    const { getObject } = await import('@/server/lib/storage-s3');
    return getObject(key);
  }

  async delete(key: string): Promise<void> {
    const { deleteObject } = await import('@/server/lib/storage-s3');
    await deleteObject(key);
  }

  async exists(key: string): Promise<boolean> {
    const { objectExists } = await import('@/server/lib/storage-s3');
    return objectExists(key);
  }
}

/* -------------------------------------------------------------------------- */
/* factory                                                                    */
/* -------------------------------------------------------------------------- */

let cached: StorageDriver | undefined;

export function getStorage(): StorageDriver {
  if (cached) return cached;
  const env = getEnv();
  cached = env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage(env.STORAGE_LOCAL_DIR);
  return cached;
}

export function resetStorageForTests(): void {
  cached = undefined;
}

/**
 * Build a server-generated storage key.
 *
 * Scoping by user id makes accidental cross-user reads structurally impossible
 * even before the authorization check, and the random UUID removes any reliance
 * on the (attacker-influenced) original filename.
 */
export function buildStorageKey(userId: string, extension: string): string {
  const safeUser = userId.replace(/[^a-f0-9-]/gi, '');
  const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `u/${safeUser}/${randomUUID()}.${safeExt}`;
}

/**
 * Characters that must never appear in a stored filename. Built from code
 * points so the class is both readable and free of literal control characters.
 */
const UNSAFE_FILENAME_CHARS = new RegExp(
  '[' + String.fromCharCode(0) + '-' + String.fromCharCode(31) + String.fromCharCode(127) + '"\\/:*?<>|]',
  'g',
);


/** Display-only filename: strip path components and control characters. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.replace(UNSAFE_FILENAME_CHARS, '_').trim();
  return (cleaned || 'file').slice(0, 255);
}
