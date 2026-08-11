// src/modules/auth/email-verification.service.ts
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveAppUrl } from 'src/common/utils/app-url.util';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { MailService } from '../mail/mail.service';

@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebaseService: FirebaseService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {}

  private getCooldownSeconds(): number {
    const value = this.configService.get('EMAIL_VERIFICATION_COOLDOWN_SECONDS');
    const cooldown = Number(value ?? 600);

    this.logger.debug(`Using email verification cooldown: ${cooldown} seconds (raw="${value}")`);

    return cooldown;
  }

  private getAppUrl(): string {
    try {
      return resolveAppUrl(this.configService.get<string>('APP_URL'));
    } catch (error) {
      this.logger.error('APP_URL is not configured');
      throw error;
    }
  }

  async sendVerificationEmail(userId: string): Promise<void> {
    this.logger.debug(
      `sendVerificationEmail called for userId=${userId}`,
      EmailVerificationService.name,
    );

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new BadRequestException('User not found');
    }

    if (user.emailVerified) {
      throw new ConflictException('Email is already verified');
    }

    const cooldownSeconds = this.getCooldownSeconds();

    if (user.lastVerificationEmailSentAt) {
      const last = user.lastVerificationEmailSentAt.getTime();
      const now = Date.now();
      const diffSeconds = Math.floor((now - last) / 1000);

      if (diffSeconds < cooldownSeconds) {
        throw new HttpException(
          'Verification email was sent recently. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    this.logger.debug(
      `Sending verification email via Firebase for userId=${userId}`,
      EmailVerificationService.name,
    );

    const appUrl = this.getAppUrl();

    try {
      const actionCodeSettings = {
        url: `${appUrl}/email-verified`,
        handleCodeInApp: false,
      };

      if (user && user.email) {
        const link = await this.firebaseService
          .getAuth()
          .generateEmailVerificationLink(user.email, actionCodeSettings);

        await this.mailService.sendVerificationEmail(user.email, link);

        await this.prisma.user.update({
          where: { id: userId },
          data: {
            lastVerificationEmailSentAt: new Date(),
          },
        });

        this.logger.log(
          `Verification email sent and timestamp updated for userId=${userId}`,
          EmailVerificationService.name,
        );
      }
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      const message = error instanceof Error ? error.message : JSON.stringify(error);

      this.logger.error(
        `Failed to send verification email for userId=${userId}, code=${code}, message=${message}`,
        error instanceof Error ? error.stack : undefined,
        EmailVerificationService.name,
      );

      if (code === 'auth/too-many-requests') {
        throw new HttpException(
          'Verification email was requested too many times. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      throw new BadRequestException('Failed to send verification email');
    }
  }
}
