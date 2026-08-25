// src/modules/auth/auth.controller.ts
import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User } from '@prisma/client';
import * as admin from 'firebase-admin';
import { CurrentFirebaseUser } from 'src/common/decorators/current-firebase-user.decorator';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { StrictAuth } from 'src/common/decorators/strict-auth.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { FirebaseAuthGuard } from 'src/common/guards/firebase-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { AuthService } from './auth.service';
import {
  SwaggerAuthMe,
  SwaggerAuthSync,
  SwaggerChangePassword,
  SwaggerCheckAvailability,
} from './auth.swagger';
import { AuthSyncRequestDto } from './dto/auth-sync-request.dto';
import { CheckAvailabilityDto } from './dto/check-availability.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { EmailVerificationService } from './email-verification.service';
import { PasswordResetService } from './password-reset.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  @Post('sync')
  @UseGuards(FirebaseAuthGuard)
  @SkipBusinessVerification()
  @SwaggerAuthSync()
  async sync(
    @CurrentFirebaseUser() firebaseUser: admin.auth.DecodedIdToken,
    @Body() body: AuthSyncRequestDto,
  ) {
    const user = await this.authService.syncUser(firebaseUser, body);
    const dto = this.authService.mapToUserDto(user);

    return successResponse({
      data: dto,
      message: 'User synced successfully',
    });
  }

  // Public on purpose: it is called before the Firebase account exists, so there is no token yet.
  // Throttled because it can be used to probe whether an email is registered.
  @Post('check-availability')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @SwaggerCheckAvailability()
  async checkAvailability(@Body() dto: CheckAvailabilityDto) {
    const result = await this.authService.checkAvailability(dto);

    return successResponse({
      data: result,
      message: 'Availability checked',
    });
  }

  @Get('me')
  @UseGuards(DbUserAuthGuard)
  @SkipBusinessVerification()
  @SwaggerAuthMe()
  async me(@CurrentUser() user: User) {
    const me = await this.authService.getMe(user.id);

    return successResponse({
      data: me,
      message: 'Current user info',
    });
  }

  @Post('send-verification-email')
  @UseGuards(DbUserAuthGuard)
  async sendEmailVerification(@CurrentUser() user: User) {
    await this.emailVerificationService.sendVerificationEmail(user.id);

    return successResponse({
      data: null,
      message: 'Verification email sent',
    });
  }

  // The password itself is changed client-side via the Firebase SDK; this only sends the
  // "your password was changed" notification. Email is taken from the authenticated user,
  // never from the body. Throttled so it cannot be used as a mailer.
  @Post('password-changed')
  @UseGuards(DbUserAuthGuard, ThrottlerGuard)
  @StrictAuth()
  @SkipBusinessVerification()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @SwaggerChangePassword()
  async passwordChanged(@CurrentUser() user: User) {
    await this.passwordResetService.notifyPasswordChanged(user);

    return successResponse({
      data: null,
      message: 'Notification sent',
    });
  }

  @Post('reset-password-request')
  async requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    await this.passwordResetService.requestPasswordReset(dto.email);

    return successResponse({
      data: null,
      message: 'If this email exists, a password reset link has been sent',
    });
  }
}
