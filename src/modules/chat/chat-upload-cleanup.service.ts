import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FileType } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { StorageService } from 'src/storage/storage.service';

import { CHAT_UPLOAD_CLEANUP_CRON } from './chat-upload.constants';

const CHAT_ORPHAN_CLEANUP_TYPES = [FileType.CHAT_IMAGE, FileType.CHAT_FILE];

@Injectable()
export class ChatUploadCleanupService {
  private readonly logger = new Logger(ChatUploadCleanupService.name);
  private readonly BATCH_SIZE = 100;
  private readonly MAX_AGE_MS = 24 * 60 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // Cleans up temporary uploads (images + files)
  // that were never attached to a message.
  @Cron(CHAT_UPLOAD_CLEANUP_CRON)
  async cleanupOrphanUploads(): Promise<void> {
    const cutoff = new Date(Date.now() - this.MAX_AGE_MS);

    const orphans = await this.prisma.file.findMany({
      where: {
        type: { in: CHAT_ORPHAN_CLEANUP_TYPES },
        messageAttachments: { none: {} },
        createdAt: { lt: cutoff },
      },
      select: { id: true, storageKey: true },
      orderBy: { createdAt: 'asc' },
      // Cleanup runs in bounded batches intentionally
      // to avoid long-running cron executions.
      take: this.BATCH_SIZE,
    });

    if (orphans.length === 0) return;

    this.logger.log(`Found ${orphans.length} orphan chat upload(s) to clean up`);

    for (const file of orphans) {
      try {
        // Guard against race with sendMessage: only delete if still unattached
        const result = await this.prisma.file.deleteMany({
          where: { id: file.id, messageAttachments: { none: {} } },
        });

        if (result.count === 0) {
          this.logger.log(`Skipped orphan cleanup — fileId=${file.id} was attached concurrently`);
          continue;
        }

        if (file.storageKey) {
          await this.storage.deleteObject(`public/${file.storageKey}`).catch((err) => {
            this.logger.warn(`Failed to cleanup S3 object for fileId=${file.id}: ${String(err)}`);
          });
        }

        this.logger.log(`Deleted orphan upload: fileId=${file.id}`);
      } catch (err) {
        this.logger.error(`Failed to delete orphan file ${file.id}: ${String(err)}`);
      }
    }
  }
}
