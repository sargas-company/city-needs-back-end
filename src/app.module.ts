import { ExpressAdapter } from '@bull-board/express';
import { BullBoardModule } from '@bull-board/nestjs';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import basicAuth from 'express-basic-auth';

import { BusinessVerificationGuard } from './common/guards/business-verification.guard';
import { LogRetentionService } from './common/services/logger/log-retention.service';
import { FirebaseModule } from './firebase/firebase.module';
import { AdminModule } from './modules/admin/admin.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { BillingModule } from './modules/billing/billing.module';
import { BookingModule } from './modules/booking/booking.module';
import { BusinessModule } from './modules/business/business.module';
import { FollowsModule } from './modules/business/follows/follows.module';
import { BusinessHoursModule } from './modules/business-hours/business-hours.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ChatModule } from './modules/chat/chat.module';
import { DevicesModule } from './modules/devices/devices.module';
import { GamificationModule } from './modules/gamification/gamification.module';
import { HealthModule } from './modules/health/health.module';
import { LaunchProgramModule } from './modules/launch-program/launch-program.module';
import { LocationsModule } from './modules/locations/locations.module';
import { MailModule } from './modules/mail/mail.module';
import { MapPointsModule } from './modules/map-points/map-points.module';
import { NeedModule } from './modules/needs/need.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OfferModule } from './modules/offers/offer.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { PoisModule } from './modules/pois/pois.module';
import { QueueModule } from './modules/queue/queue.module';
import { ReelAnalyticsModule } from './modules/reel-analytics/reel-analytics.module';
import { LikesModule } from './modules/reels/likes/likes.module';
import { ReelsPublicModule } from './modules/reels/public/reels-public.module';
import { ReelsModule } from './modules/reels/reels.module';
import { ReportsModule } from './modules/reels/reports/reports.module';
import { SavesModule } from './modules/reels/saves/saves.module';
import { ViewsModule } from './modules/reels/views/views.module';
import { ReviewModule } from './modules/review/review.module';
import { SavedBusinessesModule } from './modules/saved-businesses/saved-businesses.module';
import { SearchTermsModule } from './modules/search-terms/search-terms.module';
import { ServiceRelationsModule } from './modules/service-relations/service-relations.module';
import { ShareModule } from './modules/share/share.module';
import { StatusModule } from './modules/status/status.module';
import { TopPicksModule } from './modules/top-picks/top-picks.module';
import { UploadSessionsModule } from './modules/upload-sessions/upload-sessions.module';
import { UsersModule } from './modules/users/users.module';
import { VerificationFilesModule } from './modules/verification-files/verification-files.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 60 }],
        storage: new ThrottlerStorageRedisService({
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
        }),
      }),
    }),
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
      },
      defaultJobOptions: {
        attempts: 3,
        removeOnComplete: true,
        removeOnFail: false,
      },
    }),
    BullBoardModule.forRoot({
      route: '/queues',
      adapter: ExpressAdapter,
      middleware: basicAuth({
        challenge: true,
        users: { admin: process.env.BULL_BOARD_PASSWORD! },
      }),
    }),
    RedisModule,
    PrismaModule,
    UsersModule,
    StatusModule,
    FirebaseModule,
    LaunchProgramModule,
    AuthModule,
    BusinessHoursModule,
    CategoriesModule,
    OnboardingModule,
    StorageModule,
    UploadSessionsModule,
    VerificationFilesModule,
    SavedBusinessesModule,
    BusinessModule,
    FollowsModule,
    AvailabilityModule,
    BookingModule,
    ReviewModule,
    LocationsModule,
    BillingModule,
    ReelsModule,
    LikesModule,
    SavesModule,
    ReelsPublicModule,
    ReportsModule,
    ViewsModule,
    AnalyticsModule,
    ReelAnalyticsModule,
    AdminModule,
    QueueModule,
    DevicesModule,
    GamificationModule,
    NotificationsModule,
    MailModule,
    TopPicksModule,
    SearchTermsModule,
    ServiceRelationsModule,
    HealthModule,
    ShareModule,
    MapPointsModule,
    PoisModule,
    ChatModule,
    NeedModule,
    OfferModule,
  ],
  providers: [
    LogRetentionService,
    {
      provide: APP_GUARD,
      useClass: BusinessVerificationGuard,
    },
  ],
})
export class AppModule {}
