import { Injectable, Logger } from '@nestjs/common';
import * as admin from 'firebase-admin';

@Injectable()
export class FirebaseService {
  private readonly logger = new Logger(FirebaseService.name);

  constructor(private readonly app: admin.app.App) {
    this.logger.log(
      `FirebaseService created with app: ${app.name}, projectId: ${app.options.projectId}`,
    );
  }

  getAuth(): admin.auth.Auth {
    return this.app.auth();
  }

  getProjectId(): string | undefined {
    return this.app.options.projectId;
  }

  getMessaging(): admin.messaging.Messaging {
    this.logger.log(`Getting messaging from app: ${this.app?.name}`);
    this.logger.log(`App options projectId: ${this.app?.options?.projectId}`);
    return this.app.messaging();
  }

  async sendPush(
    token: string,
    notification: { title: string; body: string },
    data?: Record<string, string>,
  ): Promise<string> {
    return this.app.messaging().send({
      token,
      notification,
      data,
    });
  }
}
