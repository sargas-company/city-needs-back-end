import { Body, Controller, Delete, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { DevicesService } from './devices.service';
import {
  SwaggerDeleteAllDevices,
  SwaggerDeleteDevice,
  SwaggerDeleteDeviceByDeviceId,
  SwaggerRegisterDevice,
  SwaggerSetDevicePushEnabled,
} from './devices.swagger';
import { RegisterDeviceDto } from './dto/register-device.dto';
import { SetDevicePushEnabledDto } from './dto/set-device-push-enabled.dto';

@ApiTags('Devices')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@SkipBusinessVerification()
@Controller('devices')
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Post()
  @SwaggerRegisterDevice()
  async register(@CurrentUser() user: User, @Body() dto: RegisterDeviceDto) {
    const { pushEnabled } = await this.devicesService.registerDevice(
      user.id,
      dto.token,
      dto.platform,
      dto.deviceId,
    );

    return successResponse({
      data: { success: true, pushEnabled },
      message: 'Device registered',
    });
  }

  @Delete()
  @SwaggerDeleteAllDevices()
  async removeAll(@CurrentUser() user: User) {
    const count = await this.devicesService.removeAllUserDevices(user.id);

    return successResponse({
      data: { removedCount: count },
      message: `Removed ${count} device(s)`,
    });
  }

  @Patch('by-device/:deviceId')
  @SwaggerSetDevicePushEnabled()
  async setPushEnabled(
    @CurrentUser() user: User,
    @Param('deviceId') deviceId: string,
    @Body() dto: SetDevicePushEnabledDto,
  ) {
    const updated = await this.devicesService.setPushEnabled(user.id, deviceId, dto.enabled);

    return successResponse({
      data: updated ? { pushEnabled: dto.enabled } : null,
      message: updated ? 'Device updated' : 'Device not found',
    });
  }

  // Must stay above @Delete(':token') — otherwise the ':token' param route swallows this path.
  @Delete('by-device/:deviceId')
  @SwaggerDeleteDeviceByDeviceId()
  async removeByDeviceId(@CurrentUser() user: User, @Param('deviceId') deviceId: string) {
    const deleted = await this.devicesService.removeDeviceByDeviceId(user.id, deviceId);

    return successResponse({
      data: deleted ? { success: true } : null,
      message: deleted ? 'Device removed' : 'Device not found',
    });
  }

  @Delete(':token')
  @SwaggerDeleteDevice()
  async remove(@CurrentUser() user: User, @Param('token') token: string) {
    const deleted = await this.devicesService.removeDevice(user.id, token);

    return successResponse({
      data: deleted ? { success: true } : null,
      message: deleted ? 'Device removed' : 'Device not found',
    });
  }
}
