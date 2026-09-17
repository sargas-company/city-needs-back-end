import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { ServiceRelationsController } from './service-relations.controller';
import { ServiceRelationsService } from './service-relations.service';

@Module({
  imports: [FirebaseModule, QueueModule],
  controllers: [ServiceRelationsController],
  providers: [ServiceRelationsService, PrismaService],
  exports: [ServiceRelationsService],
})
export class ServiceRelationsModule {}
