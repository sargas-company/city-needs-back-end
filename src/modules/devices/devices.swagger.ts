import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { RegisterDeviceDto } from './dto/register-device.dto';

export function SwaggerRegisterDevice() {
  return applyDecorators(
    ApiTags('Devices'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Register device for push notifications',
      description: 'Registers or updates an FCM device token for the authenticated user.',
    }),
    ApiBody({ type: RegisterDeviceDto }),
    ApiOkResponse({
      description: 'Device registered successfully',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerDeleteDevice() {
  return applyDecorators(
    ApiTags('Devices'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Remove device token',
      description: 'Removes an FCM device token for the authenticated user (e.g. on logout).',
    }),
    ApiParam({
      name: 'token',
      description: 'FCM device token to remove',
    }),
    ApiOkResponse({
      description: 'Device removed or not found',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}
