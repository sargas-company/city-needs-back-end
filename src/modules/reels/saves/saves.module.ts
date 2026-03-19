import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { SavesController } from './saves.controller';
import { SavesService } from './saves.service';

@Module({
  imports: [PrismaModule, FirebaseModule],
  controllers: [SavesController],
  providers: [SavesService],
})
export class SavesModule {}
