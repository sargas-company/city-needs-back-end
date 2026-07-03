import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { UpdateLaunchProgramSettingsDto } from './dto/update-launch-program-settings.dto';
import { LaunchProgramService } from './launch-program.service';
import {
  SwaggerLaunchProgramSettings,
  SwaggerLaunchProgramUpdateSettings,
} from './launch-program.swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { DbUserAuthGuard } from '../../common/guards/db-user-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('launch-program')
export class LaunchProgramController {
  constructor(private readonly launchProgramService: LaunchProgramService) {}

  @Get('/')
  @SwaggerLaunchProgramSettings()
  async getLaunchProgram() {
    return await this.launchProgramService.getSettings();
  }

  @Patch('/')
  @SwaggerLaunchProgramUpdateSettings()
  async updateSettings(@Body() dto: UpdateLaunchProgramSettingsDto) {
    return await this.launchProgramService.updateSettings(dto);
  }
}
