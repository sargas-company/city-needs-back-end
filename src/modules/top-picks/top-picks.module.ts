import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { TopPicksPublicController } from './top-picks-public.controller';
import { TopPicksController } from './top-picks.controller';
import { TopPicksCron } from './top-picks.cron';
import { TopPicksService } from './top-picks.service';

@Module({
  imports: [FirebaseModule],
  controllers: [TopPicksController, TopPicksPublicController],
  providers: [TopPicksService, TopPicksCron, PrismaService],
  exports: [TopPicksService],
})
export class TopPicksModule {}
