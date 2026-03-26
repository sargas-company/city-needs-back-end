import { Module } from '@nestjs/common';
import { GeoapifyModule } from 'src/integrations/geoapify/geoapify.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { PoiImportService } from './poi-import.service';
import { PoisController } from './pois.controller';
import { PoisService } from './pois.service';

@Module({
  imports: [PrismaModule, GeoapifyModule],
  controllers: [PoisController],
  providers: [PoisService, PoiImportService],
  exports: [PoisService, PoiImportService],
})
export class PoisModule {}
