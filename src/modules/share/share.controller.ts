import { Controller, Get, Param, Res } from '@nestjs/common';
import { Response } from 'express';
import { Public } from 'src/common/decorators/public.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';

import { SHARE_CONFIG, SHARE_ENTITIES, ShareEntityConfig, ShareEntityType } from './share.config';

@Controller('share')
@Public()
@SkipBusinessVerification()
export class ShareController {
  @Get('reel/:id')
  shareReel(@Param('id') id: string, @Res() res: Response) {
    return this.renderSharePage(res, 'reel', id);
  }

  // Future endpoints:
  // @Get('business/:id')
  // shareBusiness(@Param('id') id: string, @Res() res: Response) {
  //   return this.renderSharePage(res, 'business', id);
  // }

  private renderSharePage(res: Response, entityType: ShareEntityType, entityId: string) {
    const entity: ShareEntityConfig = SHARE_ENTITIES[entityType];
    const deepLink = `${SHARE_CONFIG.deepLinkScheme}${entityType}/${entityId}`;

    const html = this.generateHtml(deepLink, entity);

    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  }

  private generateHtml(deepLink: string, entity: ShareEntityConfig): string {
    const { appName, fallbackTimeout, stores, ogDefaults } = SHARE_CONFIG;

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${appName} - ${entity.type.charAt(0).toUpperCase() + entity.type.slice(1)}</title>
    <meta property="og:title" content="${entity.title}">
    <meta property="og:description" content="${entity.description}">
    <meta property="og:site_name" content="${ogDefaults.siteName}">
    <meta http-equiv="refresh" content="0;url=${deepLink}">
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100vh;
            margin: 0;
            background: #000000;
            color: white;
            text-align: center;
        }
        a { color: white; }
        .container { padding: 20px; }
        h2 { margin-bottom: 16px; }
        p { margin: 0; opacity: 0.8; }
    </style>
</head>
<body>
    <div class="container">
        <h2>Opening ${appName}...</h2>
        <p>If nothing happens, <a href="${deepLink}">tap here</a></p>
    </div>
    <script>
        window.location.href = "${deepLink}";
        setTimeout(function() {
            var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
            window.location.href = isIOS
                ? "${stores.ios}"
                : "${stores.android}";
        }, ${fallbackTimeout});
    </script>
</body>
</html>`;
  }
}
