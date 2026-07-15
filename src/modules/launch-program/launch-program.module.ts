import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { LaunchProgramController } from './launch-program.controller';
import { LaunchProgramProcessor } from './launch-program.processor';
import { LaunchProgramScheduler } from './launch-program.scheduler';
import { LaunchProgramService } from './launch-program.service';
import { FirebaseModule } from '../../firebase/firebase.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    PrismaModule,
    BillingModule,
    NotificationsModule,
    ConfigModule,
    FirebaseModule,
    BullModule.registerQueue({
      name: 'launch-program-lock',
    }),
  ],
  providers: [LaunchProgramService, LaunchProgramScheduler, LaunchProgramProcessor],
  exports: [LaunchProgramService],
  controllers: [LaunchProgramController],
})
export class LaunchProgramModule {}
