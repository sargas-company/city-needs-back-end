import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { LaunchProgramModule } from '../launch-program/launch-program.module';

@Module({
  imports: [FirebaseModule, LaunchProgramModule],
  controllers: [AdminController],
  providers: [AdminService, PrismaService],
  exports: [AdminService],
})
export class AdminModule {}
