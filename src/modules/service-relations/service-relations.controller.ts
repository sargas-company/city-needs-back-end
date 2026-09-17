import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { UpdateServiceRelationsDto } from './dto/update-service-relations.dto';
import { ServiceRelationsService } from './service-relations.service';
import {
  SwaggerGetServiceRelations,
  SwaggerUpdateServiceRelations,
} from './service-relations.swagger';

@ApiTags('Admin Service Relations')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/service-relations')
export class ServiceRelationsController {
  constructor(private readonly serviceRelationsService: ServiceRelationsService) {}

  @Get()
  @SwaggerGetServiceRelations()
  async findAll() {
    return successResponse({ data: await this.serviceRelationsService.getGroups() });
  }

  @Put()
  @SwaggerUpdateServiceRelations()
  async update(@Body() dto: UpdateServiceRelationsDto) {
    return successResponse({ data: await this.serviceRelationsService.replaceAll(dto) });
  }
}
