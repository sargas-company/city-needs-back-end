import { Module } from '@nestjs/common';

import { LaunchProgramService } from './launch-program.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [PrismaModule, BillingModule],
  providers: [LaunchProgramService],
  exports: [LaunchProgramService],
})
export class LaunchProgramModule {}
