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
import { SetDevicePushEnabledDto } from './dto/set-device-push-enabled.dto';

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
      description:
        'Device registered successfully. `data.pushEnabled` is the stored switch of this device, carried over from its previous row.',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerSetDevicePushEnabled() {
  return applyDecorators(
    ApiTags('Devices'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Turn push notifications on or off for a device',
      description:
        "Updates the authenticated user's row for this physical device without removing it, so the choice survives token rotation and re-registration. Disabled devices are skipped when sending pushes.",
    }),
    ApiParam({
      name: 'deviceId',
      description: 'Stable client-generated device identifier sent at registration',
    }),
    ApiBody({ type: SetDevicePushEnabledDto }),
    ApiOkResponse({
      description: 'Device updated (`data.pushEnabled`) or not found (`data: null`)',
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
      description: 'Removes a device token for the authenticated user.',
    }),
    ApiParam({
      name: 'token',
      description: 'Device token to remove',
    }),
    ApiOkResponse({
      description: 'Device removed or not found',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerDeleteDeviceByDeviceId() {
  return applyDecorators(
    ApiTags('Devices'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Remove device by stable device id (logout)',
      description:
        "Removes the authenticated user's row for this physical device. Preferred over removing by token on logout: the push token may have rotated since registration, while deviceId has not.",
    }),
    ApiParam({
      name: 'deviceId',
      description: 'Stable client-generated device identifier sent at registration',
    }),
    ApiOkResponse({
      description: 'Device removed or not found',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerDeleteAllDevices() {
  return applyDecorators(
    ApiTags('Devices'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Remove all user devices (logout)',
      description:
        'Removes all device tokens for the authenticated user. Call this on logout to stop receiving push notifications.',
    }),
    ApiOkResponse({
      description: 'All devices removed',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}
