import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { AdminCategoriesService } from './admin-categories.service';
import {
  SwaggerCreateAdminCategory,
  SwaggerDeleteAdminCategory,
  SwaggerListAdminCategories,
  SwaggerUpdateAdminCategory,
} from './admin-categories.swagger';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@ApiTags('Admin Categories')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly adminCategoriesService: AdminCategoriesService) {}

  @Get()
  @SwaggerListAdminCategories()
  async findAll() {
    return successResponse({ data: await this.adminCategoriesService.list() });
  }

  @Post()
  @SwaggerCreateAdminCategory()
  async create(@Body() dto: CreateCategoryDto) {
    return successResponse({ data: await this.adminCategoriesService.create(dto) }, 201);
  }

  @Patch(':id')
  @SwaggerUpdateAdminCategory()
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return successResponse({ data: await this.adminCategoriesService.update(id, dto) });
  }

  @Delete(':id')
  @SwaggerDeleteAdminCategory()
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.adminCategoriesService.remove(id);
    return successResponse({ data: null });
  }
}
