import { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import {
  StorageBucket,
  StorageProvider,
  StoredFile,
  UploadInput,
} from './storage.interface';

/**
 * Cloudinary storage, used whenever CLOUDINARY_URL is set (required on
 * Vercel, whose servers can't keep files on disk).
 *
 *  - photos / attachments → public delivery URL (stored straight in the DB)
 *  - documents / receipts / reports → uploaded as `private`; only a key is
 *    stored, and getSignedUrl() turns it into a short-lived download link
 *
 * Talks to Cloudinary's REST API directly (signed uploads), so no SDK is needed.
 * CLOUDINARY_URL format (Cloudinary dashboard → API Keys):
 *   cloudinary://<api_key>:<api_secret>@<cloud_name>
 */

const PUBLIC_BUCKETS: ReadonlySet<StorageBucket> = new Set(['photos', 'attachments']);
const FOLDER = 'vocation-movement';
/** Keys of private Cloudinary files start with this; older local-disk keys don't. */
const KEY_PREFIX = 'cld:';

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/** Parse `cloudinary://<api_key>:<api_secret>@<cloud_name>`; null if malformed. */
export function parseCloudinaryUrl(value: string): CloudinaryCredentials | null {
  const m = /^cloudinary:\/\/([^:@\s]+):([^@\s]+)@([^/?\s]+)\/?$/.exec(value.trim());
  if (!m) return null;
  return {
    apiKey: decodeURIComponent(m[1]),
    apiSecret: decodeURIComponent(m[2]),
    cloudName: m[3],
  };
}

/** Cloudinary API signature: sorted `k=v&…` + secret, SHA-1 hex. */
function sign(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(toSign + apiSecret).digest('hex');
}

interface UploadResponse {
  public_id: string;
  secure_url: string;
  resource_type: string;
  type: string;
  format?: string;
  bytes: number;
  error?: { message: string };
}

export class CloudinaryStorageProvider implements StorageProvider {
  private readonly logger = new Logger('CloudinaryStorage');

  constructor(
    private readonly creds: CloudinaryCredentials,
    /** Base URL for files stored on local disk before Cloudinary was set up. */
    private readonly legacyBaseUrl: string,
  ) {}

  async upload(input: UploadInput): Promise<StoredFile> {
    const isPublic = PUBLIC_BUCKETS.has(input.bucket);
    const params: Record<string, string | number> = {
      public_id: `${FOLDER}/${input.bucket}/${randomUUID()}`,
      timestamp: Math.floor(Date.now() / 1000),
      type: isPublic ? 'upload' : 'private',
    };

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(input.buffer)], { type: input.mimeType }), input.filename || 'upload');
    for (const [k, v] of Object.entries(params)) form.append(k, String(v));
    form.append('api_key', this.creds.apiKey);
    form.append('signature', sign(params, this.creds.apiSecret));

    // "auto" lets Cloudinary pick image (photos, PDFs) or raw as appropriate.
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${this.creds.cloudName}/auto/upload`,
      { method: 'POST', body: form },
    );
    const body = (await res.json().catch(() => ({}))) as Partial<UploadResponse>;
    if (!res.ok || !body.public_id || !body.secure_url) {
      const reason = body.error?.message ?? `HTTP ${res.status}`;
      this.logger.error(`Upload to Cloudinary failed (${input.bucket}): ${reason}`);
      throw new Error(`Cloudinary upload failed: ${reason}`);
    }

    // Private files are reached through a signed link later, so store a key
    // that carries everything getSignedUrl() needs.
    const key = isPublic
      ? body.public_id
      : `${KEY_PREFIX}${body.resource_type}:${body.type}:${body.format ?? ''}:${body.public_id}`;

    return {
      key,
      url: body.secure_url,
      mimeType: input.mimeType,
      sizeBytes: body.bytes ?? input.buffer.length,
    };
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    if (!key.startsWith(KEY_PREFIX)) {
      // Uploaded to local disk before Cloudinary was configured.
      return `${this.legacyBaseUrl.replace(/\/$/, '')}/storage/${key}`;
    }
    const [resourceType, type, format, ...rest] = key.slice(KEY_PREFIX.length).split(':');
    const publicId = rest.join(':');
    const now = Math.floor(Date.now() / 1000);
    const params: Record<string, string | number> = {
      public_id: publicId,
      type,
      timestamp: now,
      expires_at: now + expiresInSeconds,
      ...(format ? { format } : {}),
    };
    const query = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      api_key: this.creds.apiKey,
      signature: sign(params, this.creds.apiSecret),
    });
    return `https://api.cloudinary.com/v1_1/${this.creds.cloudName}/${resourceType}/download?${query}`;
  }
}
