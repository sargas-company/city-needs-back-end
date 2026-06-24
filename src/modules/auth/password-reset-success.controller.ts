// src/modules/auth/password-reset-success.controller.ts
import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';

import { getAppDeepLink, renderAuthRedirectPage } from './auth-redirect-page';
import { Public } from '../../common/decorators/public.decorator';

/**
 * Landing page Firebase redirects to after a user resets their password on the
 * hosted screen (actionCodeSettings.url -> `${APP_URL}/password-reset-success`).
 *
 * Confirms the reset and bounces the user back into the mobile app via its
 * custom URL scheme, with a manual fallback button.
 */
@ApiExcludeController()
@Controller('password-reset-success')
export class PasswordResetSuccessController {
  constructor(private readonly configService: ConfigService) {}

  @Public()
  @Get()
  passwordResetSuccess(@Res() res: Response): void {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderAuthRedirectPage({
        title: 'Your password has been reset',
        message: 'You can now return to the City Needs app and sign in with your new password.',
        deepLink: getAppDeepLink(this.configService, 'sign-in'),
      }),
    );
  }
}
