import { Global, Module } from '@nestjs/common';
import { UploadsService } from './uploads.service';

/**
 * Global uploads module. Wraps the storage provider with validation
 * (PRD §6). Religious & Messages modules inject UploadsService directly;
 * there is intentionally no generic public upload controller.
 */
@Global()
@Module({
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
