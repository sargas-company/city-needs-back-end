import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';

import { FIREBASE_ADMIN_APP } from './firebase.constants';
import { FirebaseService } from './firebase.service';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: FIREBASE_ADMIN_APP,
      inject: [ConfigService],
      useFactory: (config: ConfigService): admin.app.App => {
        const logger = new Logger('FirebaseModule');

        const projectId = config.get<string>('FIREBASE_PROJECT_ID');
        const clientEmail = config.get<string>('FIREBASE_CLIENT_EMAIL');
        const privateKey = config.get<string>('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g, '\n');

        if (!projectId) throw new Error('FIREBASE_PROJECT_ID is missing');
        if (!clientEmail) throw new Error('FIREBASE_CLIENT_EMAIL is missing');
        if (!privateKey) throw new Error('FIREBASE_PRIVATE_KEY is missing');

        logger.log(`Initializing Firebase for project: ${projectId}`);
        logger.log(`Client email: ${clientEmail}`);
        logger.log(`Private key length: ${privateKey.length}`);

        // Check if app already exists
        const existingApp = admin.apps.find((app) => app?.name === projectId);
        if (existingApp) {
          logger.log(`Reusing existing Firebase app: ${projectId}`);
          return existingApp;
        }

        const app = admin.initializeApp(
          {
            credential: admin.credential.cert({
              projectId,
              clientEmail,
              privateKey,
            }),
            projectId,
          },
          projectId, // Use projectId as app name
        );

        logger.log(`Firebase Admin initialized: ${projectId}`);
        return app;
      },
    },
    {
      provide: FirebaseService,
      inject: [FIREBASE_ADMIN_APP],
      useFactory: (app: admin.app.App) => new FirebaseService(app),
    },
  ],
  exports: [FirebaseService, FIREBASE_ADMIN_APP],
})
export class FirebaseModule {}
