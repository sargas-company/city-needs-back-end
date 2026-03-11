import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { DevicePlatform, NotificationType } from '@prisma/client';
import { Job } from 'bullmq';
import { ApnsService } from 'src/apns/apns.service';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

const FCM_MAX_TOKENS = 500;

export interface NotificationJobPayload {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
}

@Processor('notifications', {
  concurrency: 5,
})
export class NotificationsProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebaseService: FirebaseService,
    private readonly apnsService: ApnsService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobPayload>): Promise<void> {
    const { userId, type, title, body, data } = job.data;

    const devices = await this.prisma.device.findMany({
      where: { userId },
    });

    if (devices.length === 0) {
      this.logger.warn(`No devices found for user ${userId}`);
      return;
    }

    // Split devices by platform
    const iosDevices = devices.filter((d) => d.platform === DevicePlatform.IOS);
    const androidDevices = devices.filter((d) => d.platform === DevicePlatform.ANDROID);

    const notification = { title, body };
    const pushData: Record<string, string> = {
      type,
      ...(data ?? {}),
    };
    const allInvalidTokens: string[] = [];

    // iOS → APNS (direct)
    if (iosDevices.length > 0) {
      if (this.apnsService.isConfigured()) {
        const iosTokens = iosDevices.map((d) => d.token);
        try {
          const result = await this.apnsService.sendMulticast(iosTokens, notification, pushData);
          this.logger.log(`APNS: ${result.successCount} success, ${result.failureCount} failed`);
          allInvalidTokens.push(...result.invalidTokens);
        } catch (error: unknown) {
          this.logger.error(`APNS multicast failed for user ${userId}: ${String(error)}`);
        }
      } else {
        this.logger.warn('APNS not configured - skipping iOS push notifications');
      }
    }

    // Android → FCM
    if (androidDevices.length > 0) {
      const allAndroidTokens = androidDevices.map((d) => d.token);

      for (let i = 0; i < allAndroidTokens.length; i += FCM_MAX_TOKENS) {
        const tokens = allAndroidTokens.slice(i, i + FCM_MAX_TOKENS);

        try {
          const response = await this.firebaseService.getMessaging().sendEachForMulticast({
            tokens,
            notification,
            data: pushData,
            android: {
              notification: {
                sound: 'default',
              },
            },
          });

          this.logger.log(`FCM: ${response.successCount} success, ${response.failureCount} failed`);

          response.responses.forEach((resp, idx) => {
            if (resp.error) {
              const code = resp.error.code;
              if (
                code === 'messaging/invalid-registration-token' ||
                code === 'messaging/registration-token-not-registered'
              ) {
                allInvalidTokens.push(tokens[idx]);
              } else {
                this.logger.error(`FCM failed for token ${tokens[idx]}: ${resp.error.message}`);
              }
            }
          });
        } catch (error: unknown) {
          this.logger.error(`FCM multicast failed for user ${userId}: ${String(error)}`);
          if (error instanceof Error) {
            this.logger.error(`Error name: ${error.name}`);
            this.logger.error(`Error message: ${error.message}`);
            this.logger.error(`Error stack: ${error.stack}`);
            const firebaseError = error as { code?: string; errorInfo?: unknown };
            if (firebaseError.code) {
              this.logger.error(`Firebase error code: ${firebaseError.code}`);
            }
            if (firebaseError.errorInfo) {
              this.logger.error(`Firebase errorInfo: ${JSON.stringify(firebaseError.errorInfo)}`);
            }
          }
          throw error;
        }
      }
    }

    // Cleanup invalid tokens from both platforms
    if (allInvalidTokens.length > 0) {
      try {
        await this.prisma.device.deleteMany({
          where: { token: { in: allInvalidTokens } },
        });
        this.logger.log(`Removed ${allInvalidTokens.length} invalid device token(s)`);
      } catch (error: unknown) {
        this.logger.error(`Failed to cleanup invalid tokens: ${String(error)}`);
      }
    }
  }

  async onModuleDestroy() {
    await this.worker.close();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.log(`Job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
