import { getEnv } from './env';
import { AppError } from './errors';

/**
 * Minimal S3 client.
 *
 * Implemented directly against the S3 REST API with SigV4 signing rather than
 * pulling in the AWS SDK: the operations needed here (put/get/delete/head) are
 * four verbs, and the signing logic is auditable in one file. This keeps the
 * dependency surface small and avoids shipping a large SDK into every route.
 *
 * Works with any S3-compatible endpoint: AWS S3, Cloudflare R2, MinIO, Backblaze.
 */

interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  bucket: string;
  endpoint: string;
}

function credentials(): Credentials {
  const env = getEnv();
  if (!env.STORAGE_URL || !env.STORAGE_KEY || !env.STORAGE_SECRET) {
    throw AppError.internal('S3 storage is not configured');
  }
  return {
    accessKeyId: env.STORAGE_KEY,
    secretAccessKey: env.STORAGE_SECRET,
    region: env.STORAGE_REGION ?? 'auto',
    bucket: env.STORAGE_BUCKET,
    endpoint: env.STORAGE_URL.replace(/\/+$/, ''),
  };
}

async function sha256Hex(payload: Uint8Array | string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256')
    .update(typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload)
    .digest('hex');
}

async function hmac(key: Buffer | string, data: string): Promise<Buffer> {
  const { createHmac } = await import('node:crypto');
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

function amzDate(now: Date): { amz: string; stamp: string } {
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amz, stamp: amz.slice(0, 8) };
}

/** AWS Signature Version 4. */
async function signedRequest(
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD',
  key: string,
  body: Buffer | undefined,
  contentType: string | undefined,
): Promise<{ url: string; headers: Record<string, string>; body: Buffer | undefined }> {
  const creds = credentials();
  const { amz, stamp } = amzDate(new Date());
  const url = `${creds.endpoint}/${creds.bucket}/${encodeKey(key)}`;
  const payloadHash = await sha256Hex(body ?? new Uint8Array());

  const headers: Record<string, string> = {
    host: new URL(creds.endpoint).host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amz,
  };
  if (contentType) headers['content-type'] = contentType;

  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${headers[name]}`).join('\n');
  const signedHeaders = signedHeaderNames.join(';');

  const canonicalRequest = [
    method,
    `/${encodeKey(key)}`,
    '',
    canonicalHeaders,
    '',
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${stamp}/${creds.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amz,
    scope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await hmac(
    await hmac(
      await hmac(await hmac(`AWS4${creds.secretAccessKey}`, stamp), creds.region),
      's3',
    ),
    'aws4_request',
  );

  const signature = (await hmac(signingKey, stringToSign)).toString('hex');
  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { url, headers, body };
}

export async function putObject(key: string, bytes: Buffer, mimeType: string): Promise<void> {
  const { url, headers, body } = await signedRequest('PUT', key, bytes, mimeType);
  const response = await fetch(url, {
    method: 'PUT',
    headers,
    // Copy into a fresh ArrayBuffer so the body type matches the fetch signature.
    body: new Uint8Array(body ?? new Uint8Array()),
  });
  if (!response.ok) {
    throw AppError.internal(`S3 upload failed with status ${response.status}`);
  }
}

export async function getObject(key: string): Promise<Buffer> {
  const { url, headers } = await signedRequest('GET', key, undefined, undefined);
  const response = await fetch(url, { method: 'GET', headers });
  if (response.status === 404) throw AppError.notFound('Document');
  if (!response.ok) {
    throw AppError.internal(`S3 download failed with status ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteObject(key: string): Promise<void> {
  const { url, headers } = await signedRequest('DELETE', key, undefined, undefined);
  const response = await fetch(url, { method: 'DELETE', headers });
  if (!response.ok && response.status !== 404) {
    throw AppError.internal(`S3 delete failed with status ${response.status}`);
  }
}

export async function objectExists(key: string): Promise<boolean> {
  const { url, headers } = await signedRequest('HEAD', key, undefined, undefined);
  const response = await fetch(url, { method: 'HEAD', headers });
  return response.ok;
}