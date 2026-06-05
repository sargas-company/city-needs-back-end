import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { successResponse } from 'src/common/utils/response.util';

import { BusinessPublicService } from './business-public.service';
import { BusinessPublicGetBusinessesSwagger } from './business-public.swagger';
import { GetBusinessesQueryDto } from './dto/get-businesses-query.dto';
import { OptionalAuthGuard } from '../../../common/guards/optional-auth.guard';

@ApiTags('Businesses')
@ApiBearerAuth()
@UseGuards(OptionalAuthGuard)
@Controller('businesses')
export class BusinessPublicController {
  constructor(private readonly businessPublicService: BusinessPublicService) {}
  @Get()
  @BusinessPublicGetBusinessesSwagger()
  async getBusinesses(@Query() query: GetBusinessesQueryDto, @CurrentUser() user?: User) {
    const result = await this.businessPublicService.getBusinesses(query, user?.id);
    return successResponse(result);
  }
}
