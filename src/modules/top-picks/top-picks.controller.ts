import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { CreateTopPickGroupDto } from './dto/create-top-pick-group.dto';
import { GetTopPickGroupsQueryDto } from './dto/get-top-pick-groups-query.dto';
import { TopPicksService } from './top-picks.service';
import {
  SwaggerActivateTopPickGroup,
  SwaggerCreateTopPickGroup,
  SwaggerDeactivateTopPickGroup,
  SwaggerGetTopPickGroup,
  SwaggerGetTopPickGroups,
} from './top-picks.swagger';

@ApiTags('Admin Top Picks')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/top-picks')
export class TopPicksController {
  constructor(private readonly topPicksService: TopPicksService) {}

  @Post()
  @SwaggerCreateTopPickGroup()
  async create(@Body() dto: CreateTopPickGroupDto) {
    const result = await this.topPicksService.createTopPickGroup(dto);
    return successResponse({ data: result });
  }

  @Get()
  @SwaggerGetTopPickGroups()
  async findAll(@Query() query: GetTopPickGroupsQueryDto) {
    const result = await this.topPicksService.getGroups(query);
    return successResponse({ data: result });
  }

  @Get(':id')
  @SwaggerGetTopPickGroup()
  async findOne(@Param('id') id: string) {
    const result = await this.topPicksService.getGroupById(id);
    return successResponse({ data: result });
  }

  @Patch(':id/deactivate')
  @SwaggerDeactivateTopPickGroup()
  async deactivate(@Param('id') id: string) {
    const result = await this.topPicksService.deactivateGroup(id);
    return successResponse({ data: result });
  }

  @Patch(':id/activate')
  @SwaggerActivateTopPickGroup()
  async activate(@Param('id') id: string) {
    const result = await this.topPicksService.activateGroup(id);
    return successResponse({ data: result });
  }
}
