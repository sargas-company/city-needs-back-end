import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { LaunchProgramProcessor } from './launch-program.processor';
import { LaunchProgramScheduler } from './launch-program.scheduler';
import { LaunchProgramService } from './launch-program.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    PrismaModule,
    BillingModule,
    NotificationsModule,
    ConfigModule,
    BullModule.registerQueue({
      name: 'launch-program-lock',
    }),
  ],
  providers: [LaunchProgramService, LaunchProgramScheduler, LaunchProgramProcessor],
  exports: [LaunchProgramService],
})
export class LaunchProgramModule {}
