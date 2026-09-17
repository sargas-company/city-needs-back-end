import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { SearchTermsController } from './search-terms.controller';
import { SearchTermsService } from './search-terms.service';

@Module({
  imports: [FirebaseModule, QueueModule],
  controllers: [SearchTermsController],
  providers: [SearchTermsService, PrismaService],
  exports: [SearchTermsService],
})
export class SearchTermsModule {}
