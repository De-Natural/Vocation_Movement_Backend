import { Inject, Injectable } from '@nestjs/common';
import {
  STORAGE_PROVIDER,
  StorageProvider,
  StorageBucket,
  StoredFile,
} from '../providers/storage/storage.interface';
import { AppException } from '../common/http/app-exception';

/** Per-bucket validation rules (PRD §6 File Upload table). */
interface UploadRule {
  maxBytes: number;
  mimeTypes: string[];
}

const RULES: Record<StorageBucket, UploadRule> = {
  photos: {
    maxBytes: 5 * 1024 * 1024, // 5 MB
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  attachments: {
    maxBytes: 8 * 1024 * 1024, // 8 MB
    mimeTypes: ['image/jpeg', 'image/png'],
  },
  documents: {
    maxBytes: 20 * 1024 * 1024, // 20 MB
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  },
  receipts: { maxBytes: 2 * 1024 * 1024, mimeTypes: ['application/pdf'] },
  reports: { maxBytes: 10 * 1024 * 1024, mimeTypes: ['application/pdf'] },
};

export interface IncomingFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class UploadsService {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async store(bucket: StorageBucket, file: IncomingFile): Promise<StoredFile> {
    if (!file || !file.buffer) {
      throw AppException.badRequest('No file provided', 'NO_FILE');
    }
    const rule = RULES[bucket];
    if (!rule.mimeTypes.includes(file.mimetype)) {
      throw AppException.badRequest(
        `Unsupported file type "${file.mimetype}". Allowed: ${rule.mimeTypes.join(', ')}`,
        'UNSUPPORTED_MEDIA_TYPE',
      );
    }
    if (file.size > rule.maxBytes) {
      throw AppException.badRequest(
        `File too large. Max ${Math.round(rule.maxBytes / 1024 / 1024)} MB for ${bucket}.`,
        'FILE_TOO_LARGE',
      );
    }
    return this.storage.upload({
      bucket,
      filename: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer,
    });
  }

  /** Resolve a private-bucket key into a time-limited signed URL. */
  async signedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    return this.storage.getSignedUrl(key, expiresInSeconds);
  }
}
