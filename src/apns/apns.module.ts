import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ApnsService } from './apns.service';

@Module({
  imports: [ConfigModule],
  providers: [ApnsService],
  exports: [ApnsService],
})
export class ApnsModule {}
