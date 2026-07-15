import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { UpdateLaunchProgramSettingsDto } from './dto/update-launch-program-settings.dto';

export function SwaggerLaunchProgramSettings() {
  return applyDecorators(
    ApiTags('Launch Program'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Get launch program settings (admin only)' }),
    ApiResponse({
      status: 200,
      description: 'List of all settings',
      type: UpdateLaunchProgramSettingsDto,
    }),
  );
}

export function SwaggerLaunchProgramUpdateSettings() {
  return applyDecorators(
    ApiTags('Launch Program'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Update launch program settings (admin only)' }),
    ApiResponse({
      status: 200,
      description: 'Updated settings',
      type: UpdateLaunchProgramSettingsDto,
    }),
  );
}
