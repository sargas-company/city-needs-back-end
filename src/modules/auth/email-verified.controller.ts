// src/modules/auth/email-verified.controller.ts
import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';

import { getAppDeepLink, renderAuthRedirectPage } from './auth-redirect-page';
import { Public } from '../../common/decorators/public.decorator';

/**
 * Landing page Firebase redirects to after a user taps "Continue" on the
 * hosted email-verification screen (actionCodeSettings.url -> `${APP_URL}/email-verified`).
 *
 * The page confirms verification and tries to bounce the user back into the
 * mobile app via its custom URL scheme, with a manual fallback button.
 */
@ApiExcludeController()
@Controller('email-verified')
export class EmailVerifiedController {
  constructor(private readonly configService: ConfigService) {}

  @Public()
  @Get()
  emailVerified(@Res() res: Response): void {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderAuthRedirectPage({
        title: 'Your email is verified',
        message: 'You can now return to the City Needs app and sign in.',
        deepLink: getAppDeepLink(this.configService),
      }),
    );
  }
}
