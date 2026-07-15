import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { FirebaseAuthGuard } from 'src/common/guards/firebase-auth.guard';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { BillingModule } from 'src/modules/billing/billing.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { EmailVerifiedController } from './email-verified.controller';
import { MeLocationController } from './me-location.controller';
import { MeLocationService } from './me-location.service';
import { PasswordResetSuccessController } from './password-reset-success.controller';
import { PasswordResetService } from './password-reset.service';
import { OptionalAuthGuard } from '../../common/guards/optional-auth.guard';
import { LaunchProgramModule } from '../launch-program/launch-program.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [FirebaseModule, HttpModule, BillingModule, MailModule, LaunchProgramModule],
  controllers: [
    AuthController,
    MeLocationController,
    EmailVerifiedController,
    PasswordResetSuccessController,
  ],
  providers: [
    AuthService,
    PrismaService,
    FirebaseAuthGuard,
    DbUserAuthGuard,
    OptionalAuthGuard,
    EmailVerificationService,
    MeLocationService,
    PasswordResetService,
  ],
  exports: [AuthService],
})
export class AuthModule {}
