// src/modules/auth/auth-redirect-page.ts
import { ConfigService } from '@nestjs/config';

/**
 * Builds the mobile app deep link from MOBILE_APP_SCHEME (value without "://").
 * Used by the web landing pages Firebase redirects to after the user taps
 * "Continue" on its hosted email-verification / password-reset screens.
 *
 * Expo deep links use the `<scheme>://path` form (two slashes). Route groups
 * like `(auth)` are omitted from the URL, so the sign-in screen is `sign-in`.
 *
 * @param path Optional in-app route to open, e.g. "sign-in". Omit for app root.
 */
export function getAppDeepLink(configService: ConfigService, path = ''): string {
  const scheme = configService.get<string>('MOBILE_APP_SCHEME') ?? 'cityneedsfrontend';
  const normalizedScheme = scheme.replace(/:\/\/$/, '');
  const normalizedPath = path.replace(/^\/+/, '');
  return `${normalizedScheme}://${normalizedPath}`;
}

interface AuthRedirectPageOptions {
  title: string;
  message: string;
  deepLink: string;
}

/**
 * Renders a small landing page that confirms the action succeeded and bounces
 * the user back into the mobile app via its custom URL scheme, with a manual
 * fallback button for browsers that block the automatic scheme redirect.
 */
export function renderAuthRedirectPage({
  title,
  message,
  deepLink,
}: AuthRedirectPageOptions): string {
  const safeDeepLink = deepLink.replace(/"/g, '&quot;');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${title} — City Needs</title>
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
    <h1>${title}</h1>
    <p>${message}</p>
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
