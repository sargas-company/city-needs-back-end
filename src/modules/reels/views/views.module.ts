import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { ViewsController } from './views.controller';
import { ViewsService } from './views.service';

@Module({
  imports: [PrismaModule, FirebaseModule],
  controllers: [ViewsController],
  providers: [ViewsService],
})
export class ViewsModule {}
