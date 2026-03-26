import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { GeoapifyClient } from './geoapify.client';

@Module({
  imports: [ConfigModule],
  providers: [GeoapifyClient],
  exports: [GeoapifyClient],
})
export class GeoapifyModule {}
