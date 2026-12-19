/**
 * Storage provider abstraction (PRD §6).
 *
 * Profile photos & message attachments → Cloudinary (public URLs).
 * Verification docs, receipts, reports    → private S3 (signed URLs).
 *
 * The stub writes files under ./storage and returns local URLs so the
 * whole app works with no cloud accounts. Swap PROVIDER_MODE=live and
 * supply keys to use the real SDKs (adapters left as clearly-marked TODOs).
 */

export type StorageBucket = 'photos' | 'attachments' | 'documents' | 'reports' | 'receipts';

export interface StoredFile {
  url: string;
  key: string;
  mimeType: string;
  sizeBytes: number;
}

export interface UploadInput {
  bucket: StorageBucket;
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

export interface StorageProvider {
  upload(input: UploadInput): Promise<StoredFile>;
  /** Private buckets return a time-limited signed URL for a stored key. */
  getSignedUrl(key: string, expiresInSeconds?: number): Promise<string>;
}

export const STORAGE_PROVIDER = 'STORAGE_PROVIDER';
