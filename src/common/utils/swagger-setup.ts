import * as process from 'node:process';

import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// The scheme name must stay 'bearer': every controller declares a bare `@ApiBearerAuth()`, which
// resolves to that default name. It was previously registered under a different name, so no
// endpoint was ever covered by the Authorize button and the prefilled token went nowhere.
const BEARER_SCHEME = 'bearer';

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle(`${process.env.PROJECT_NAME}`)
    .setDescription('The API description')
    .setVersion('0.0.1')
    // .addServer('/api')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      BEARER_SCHEME,
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('swagger', app, document, {
    swaggerOptions: {
      defaultModelsExpandDepth: -1,
      persistAuthorization: true,
      authAction: {
        [BEARER_SCHEME]: {
          name: BEARER_SCHEME,
          schema: {
            type: 'http',
            in: 'header',
            name: 'Authorization',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
          // Optional: a Firebase ID token to prefill the Authorize dialog in local development.
          value: process.env.SWAGGER_BEARER_TOKEN ?? '',
        },
      },
    },
  });
}
