// src/modules/reels/public/reels-public.module.ts

import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';

import { ReelsPublicController } from './reels-public.controller';
import { ReelsPublicService } from './reels-public.service';
import { PrismaModule } from '../../../prisma/prisma.module';
import { CategoriesModule } from '../../categories/categories.module';

@Module({
  imports: [PrismaModule, FirebaseModule, CategoriesModule],
  controllers: [ReelsPublicController],
  providers: [ReelsPublicService],
})
export class ReelsPublicModule {}
