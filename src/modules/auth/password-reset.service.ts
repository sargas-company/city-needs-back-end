// src/modules/auth/password-reset.service.ts
import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveAppUrl } from 'src/common/utils/app-url.util';

import { FirebaseService } from '../../firebase/firebase.service';
import { MailService } from '../mail/mail.service';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly firebaseService: FirebaseService,
    private readonly mailService: MailService,
  ) {}

  private getAppUrl(): string {
    try {
      return resolveAppUrl(this.configService.get<string>('APP_URL'));
    } catch (error) {
      this.logger.error('APP_URL is not configured');
      throw error;
    }
  }

  async requestPasswordReset(email: string): Promise<void> {
    this.logger.debug(`requestPasswordReset called for email=${email}`, PasswordResetService.name);

    if (!email) {
      throw new BadRequestException('Email is required');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const appUrl = this.getAppUrl();

    this.logger.debug(
      `Sending password reset email via Firebase for email=${normalizedEmail}`,
      PasswordResetService.name,
    );

    try {
      const actionCodeSettings = {
        url: `${appUrl}/password-reset-success`,
        handleCodeInApp: false,
      };

      const link = await this.firebaseService
        .getAuth()
        .generatePasswordResetLink(normalizedEmail, actionCodeSettings);

      await this.mailService.sendPasswordResetEmail(normalizedEmail, link);

      this.logger.log(
        `Password reset email sent successfully for email=${normalizedEmail}`,
        PasswordResetService.name,
      );
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      const message = error instanceof Error ? error.message : JSON.stringify(error);

      // Firebase reports an unknown address as auth/email-not-found when generating a password
      // reset link, and as auth/user-not-found elsewhere. Stay silent so this endpoint cannot be
      // used to probe whether an email is registered.
      if (code === 'auth/email-not-found' || code === 'auth/user-not-found') {
        this.logger.warn(
          `Password reset requested for non-existing email=${normalizedEmail}`,
          PasswordResetService.name,
        );
        return;
      }

      this.logger.error(
        `Failed to send password reset email for email=${normalizedEmail}, code=${code}, message=${message}`,
        error instanceof Error ? error.stack : undefined,
        PasswordResetService.name,
      );

      if (code === 'auth/too-many-requests') {
        throw new HttpException(
          'Password reset email was requested too many times. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      throw new BadRequestException('Failed to send password reset email');
    }
  }
}
