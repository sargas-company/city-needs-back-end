// src/modules/auth/email-verified.controller.ts
import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';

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
    const scheme = this.configService.get<string>('MOBILE_APP_SCHEME') ?? 'cityneedsfrontend';
    const deepLink = `${scheme.replace(/:\/\/$/, '')}://`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(this.renderPage(deepLink));
  }

  private renderPage(deepLink: string): string {
    const safeDeepLink = deepLink.replace(/"/g, '&quot;');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Email verified — City Needs</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: #0C2A63;
      color: #ffffff;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      text-align: center;
    }
    .check {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      background: #2ecc71;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 24px;
      font-size: 38px;
      line-height: 1;
    }
    h1 { font-size: 24px; margin: 0 0 12px; }
    p { font-size: 16px; line-height: 1.5; opacity: 0.85; margin: 0 0 28px; }
    a.button {
      display: inline-block;
      background: #ffffff;
      color: #0C2A63;
      text-decoration: none;
      font-weight: 600;
      font-size: 16px;
      padding: 14px 28px;
      border-radius: 12px;
    }
    a.button:active { opacity: 0.85; }
    .hint { margin-top: 20px; font-size: 13px; opacity: 0.6; }
  </style>
</head>
<body>
  <div class="card">
    <div class="check" aria-hidden="true">✓</div>
    <h1>Your email is verified</h1>
    <p>You can now return to the City Needs app and sign in.</p>
    <a class="button" id="openApp" href="${safeDeepLink}">Open City Needs app</a>
    <div class="hint">If the app doesn't open automatically, tap the button above.</div>
  </div>
  <script>
    (function () {
      var target = "${safeDeepLink}";
      setTimeout(function () {
        window.location.href = target;
      }, 750);
    })();
  </script>
</body>
</html>`;
  }
}
