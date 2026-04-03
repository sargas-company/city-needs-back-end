// src/firebase/firebase.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';

@Injectable()
export class FirebaseService {
  private readonly logger = new Logger(FirebaseService.name);
  private app: admin.app.App;

  constructor(private readonly configService: ConfigService) {
    const projectId = this.configService.get<string>('FIREBASE_PROJECT_ID');
    const clientEmail = this.configService.get<string>('FIREBASE_CLIENT_EMAIL');
    const privateKey = this.configService
      .get<string>('FIREBASE_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');

    this.logger.log(`Firebase Project ID: ${projectId}`);
    this.logger.log(`Firebase Client Email: ${clientEmail}`);
    this.logger.log(`Private Key starts with: ${privateKey?.substring(0, 30)}`);
    this.logger.log(`Private Key ends with: ${privateKey?.slice(-30)}`);
    this.logger.log(`Private Key length: ${privateKey?.length}`);

    if (!projectId || !clientEmail || !privateKey) {
      this.logger.error('Firebase env variables are missing');
      throw new Error('Firebase env variables are missing');
    }

    if (!admin.apps.length) {
      this.app = admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      });
      this.logger.log('Firebase Admin initialized');
    } else {
      this.app = admin.app();
      this.logger.log('Firebase Admin reused existing app');
    }
  }

  getAuth(): admin.auth.Auth {
    return this.app.auth();
  }

  getProjectId(): string | undefined {
    return this.app.options.projectId;
  }

  getMessaging(): admin.messaging.Messaging {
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
