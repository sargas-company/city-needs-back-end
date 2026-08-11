import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { UpdateSearchTermsDto } from './dto/update-search-terms.dto';
import { SearchTermsService } from './search-terms.service';
import { SwaggerGetSearchTerms, SwaggerUpdateSearchTerms } from './search-terms.swagger';

@ApiTags('Admin Search Terms')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/search-terms')
export class SearchTermsController {
  constructor(private readonly searchTermsService: SearchTermsService) {}

  @Get()
  @SwaggerGetSearchTerms()
  async findAll() {
    return successResponse({ data: await this.searchTermsService.getTerms() });
  }

  @Put()
  @SwaggerUpdateSearchTerms()
  async update(@Body() dto: UpdateSearchTermsDto) {
    return successResponse({ data: await this.searchTermsService.replaceAll(dto) });
  }
}
