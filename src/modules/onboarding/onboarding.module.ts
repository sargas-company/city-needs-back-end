import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { BusinessHoursModule } from 'src/modules/business-hours/business-hours.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { AuthModule } from '../auth/auth.module';
import { LaunchProgramModule } from '../launch-program/launch-program.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UploadSessionsModule } from '../upload-sessions/upload-sessions.module';

@Module({
  imports: [
    FirebaseModule,
    AuthModule,
    UploadSessionsModule,
    BusinessHoursModule,
    LaunchProgramModule,
    NotificationsModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService, PrismaService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
