import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'fs';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import {
  StorageProvider,
  StoredFile,
  UploadInput,
} from './storage.interface';

/**
 * Local-disk storage stub. Writes to ./storage/<bucket>/ and returns a
 * URL served by the app's static handler at /storage/*. Good enough for
 * dev and tests; no cloud account required.
 */
@Injectable()
export class LocalStorageProvider implements StorageProvider {
  private readonly logger = new Logger('LocalStorage');
  private readonly root = join(process.cwd(), 'storage');
  private readonly baseUrl: string;

  constructor(apiUrl: string) {
    this.baseUrl = `${apiUrl.replace(/\/$/, '')}/storage`;
  }

  async upload(input: UploadInput): Promise<StoredFile> {
    const dir = join(this.root, input.bucket);
    await fs.mkdir(dir, { recursive: true });

    const ext = extname(input.filename) || guessExt(input.mimeType);
    const key = `${input.bucket}/${randomUUID()}${ext}`;
    const fullPath = join(this.root, key);
    await fs.writeFile(fullPath, input.buffer);

    this.logger.debug(`Stored ${key} (${input.buffer.length} bytes)`);
    return {
      key,
      url: `${this.baseUrl}/${key}`,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.length,
    };
  }

  async getSignedUrl(key: string): Promise<string> {
    // Local stub: no signing, just the static URL (with a fake token so
    // the shape matches the real signed-URL contract).
    return `${this.baseUrl}/${key}?sig=local-stub`;
  }
}

function guessExt(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
  };
  return map[mime] ?? '';
}
