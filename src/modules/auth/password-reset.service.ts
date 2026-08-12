// src/modules/auth/password-reset.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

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
    const appUrl = this.configService.get<string>('APP_URL');
    if (!appUrl) {
      this.logger.error('APP_URL is not configured');
      throw new BadRequestException('APP_URL is not configured');
    }
    return appUrl;
  }

  async requestPasswordReset(email: string): Promise<void> {
    this.logger.debug(`requestPasswordReset called for email=${email}`, PasswordResetService.name);

    if (!email) {
      throw new BadRequestException('Email is required');
    }

    const appUrl = this.getAppUrl();

    this.logger.debug(
      `Sending password reset email via Firebase for email=${email}`,
      PasswordResetService.name,
    );

    try {
      const actionCodeSettings = {
        url: `${appUrl}/password-reset-success`,
        handleCodeInApp: false,
      };

      try {
        const link = await this.firebaseService
          .getAuth()
          .generatePasswordResetLink(email, actionCodeSettings);

        await this.mailService.sendPasswordResetEmail(email, link);
      } catch (error: unknown) {
        if ((error as { code?: string })?.code === 'auth/user-not-found') {
          this.logger.warn(`Password reset requested for non-existing email=${email}`);
          return; // stay silent, same as before
        }
        this.logger.error(`Failed to send password reset email for email=${email}`);
        throw new BadRequestException('Failed to send password reset email');
      }

      this.logger.log(
        `Password reset email sent successfully for email=${email}`,
        PasswordResetService.name,
      );
    } catch (error: any) {
      const firebaseError = error?.response?.data?.error?.message as string | undefined;

      if (firebaseError === 'EMAIL_NOT_FOUND') {
        this.logger.warn(
          `Password reset requested for non-existing email=${email} (Firebase EMAIL_NOT_FOUND)`,
          PasswordResetService.name,
        );
        return;
      }

      this.logger.error(
        `Failed to send password reset email for email=${email}, firebaseError=${firebaseError}`,
        error instanceof Error ? error.stack : JSON.stringify(error),
        PasswordResetService.name,
      );

      throw new BadRequestException('Failed to send password reset email');
    }
  }

  /**
   * Notifies the user that their password has just been changed (the change itself happens
   * client-side via the Firebase SDK). Never throws: the password is already changed by the time
   * this runs, so a failing notification must not surface as an error to the client.
   */
  async notifyPasswordChanged(user: { id: string; email: string | null }): Promise<void> {
    const email = user.email?.trim().toLowerCase();

    if (!email) {
      this.logger.warn(
        `Password change notification skipped, user=${user.id} has no email`,
        PasswordResetService.name,
      );
      return;
    }

    try {
      // Best effort "this wasn't me" link. A failure here must not block the notification itself.
      const link = await this.generateResetLink(email);

      await this.mailService.sendPasswordChangedEmail(email, link);

      this.logger.log(
        `Password change notification queued for user=${user.id}`,
        PasswordResetService.name,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : JSON.stringify(error);

      this.logger.error(
        `Failed to queue password change notification for user=${user.id}, message=${message}`,
        error instanceof Error ? error.stack : undefined,
        PasswordResetService.name,
      );
    }
  }

  private async generateResetLink(email: string): Promise<string | undefined> {
    try {
      return await this.firebaseService.getAuth().generatePasswordResetLink(email, {
        url: `${this.getAppUrl()}/password-reset-success`,
        handleCodeInApp: false,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : JSON.stringify(error);

      this.logger.warn(
        `Could not generate reset link for password change notification, message=${message}`,
        PasswordResetService.name,
      );
      return undefined;
    }
  }
}
