// src/modules/business/business.module.ts
import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { BusinessHoursService } from 'src/modules/business-hours/business-hours.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { StorageModule } from 'src/storage/storage.module';

import { BusinessController } from './business.controller';
import { BusinessService } from './business.service';
import { BusinessPublicController } from './public/business-public.controller';
import { BusinessPublicService } from './public/business-public.service';
import { BusinessPublicServicesController } from './services/business-public-services.controller';
import { BusinessServicesController } from './services/business-services.controller';
import { BusinessServicesService } from './services/business-services.service';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingModule } from '../booking/booking.module';
import { CategoriesModule } from '../categories/categories.module';
import { GooglePlacesModule } from '../google-places/google-places.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SearchTermsModule } from '../search-terms/search-terms.module';
import { ServiceRelationsModule } from '../service-relations/service-relations.module';
import { SmsModule } from '../sms/sms.module';
import { VerificationFilesModule } from '../verification-files/verification-files.module';
import { VideoProcessingModule } from '../video-processing/video-processing.module';

@Module({
  imports: [
    FirebaseModule,
    StorageModule,
    GooglePlacesModule,
    SmsModule,
    AvailabilityModule,
    BookingModule,
    VerificationFilesModule,
    VideoProcessingModule,
    SearchTermsModule,
    ServiceRelationsModule,
    NotificationsModule,
    CategoriesModule,
  ],
  controllers: [
    BusinessController,
    BusinessServicesController,
    BusinessPublicServicesController,
    BusinessPublicController,
  ],
  providers: [
    BusinessService,
    PrismaService,
    BusinessHoursService,
    BusinessServicesService,
    BusinessPublicService,
  ],
  exports: [BusinessService],
})
export class BusinessModule {}
