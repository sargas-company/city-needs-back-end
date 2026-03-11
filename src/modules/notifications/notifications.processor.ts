import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { Job } from 'bullmq';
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

    const allTokens = devices.map((d) => d.token);
    const pushData: Record<string, string> = {
      type,
      ...(data ?? {}),
    };
    const invalidTokens: string[] = [];

    for (let i = 0; i < allTokens.length; i += FCM_MAX_TOKENS) {
      const tokens = allTokens.slice(i, i + FCM_MAX_TOKENS);

      try {
        const response = await this.firebaseService.getMessaging().sendEachForMulticast({
          tokens,
          notification: { title, body },
          data: pushData,
          apns: {
            payload: {
              aps: {
                sound: 'default',
              },
            },
          },
          android: {
            notification: {
              sound: 'default',
            },
          },
        });

        this.logger.log(
          `Push sent: ${response.successCount} success, ${response.failureCount} failed`,
        );

        response.responses.forEach((resp, idx) => {
          if (resp.error) {
            const code = resp.error.code;
            if (
              code === 'messaging/invalid-registration-token' ||
              code === 'messaging/registration-token-not-registered'
            ) {
              invalidTokens.push(tokens[idx]);
            } else {
              this.logger.error(`Push failed for token ${tokens[idx]}: ${resp.error.message}`);
            }
          }
        });
      } catch (error: unknown) {
        this.logger.error(`FCM multicast failed for user ${userId}: ${String(error)}`);
        throw error;
      }
    }

    if (invalidTokens.length > 0) {
      try {
        await this.prisma.device.deleteMany({
          where: { token: { in: invalidTokens } },
        });
        this.logger.log(`Removed ${invalidTokens.length} invalid device token(s)`);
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
