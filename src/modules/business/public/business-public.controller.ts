import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { successResponse } from 'src/common/utils/response.util';

import { BusinessPublicService } from './business-public.service';
import {
  BusinessPublicGetBusinessesSwagger,
  BusinessPublicGetGoogleBusinessDetailsSwagger,
} from './business-public.swagger';
import { GetBusinessesQueryDto } from './dto/get-businesses-query.dto';
import { GoogleBusinessDetailsDto } from './dto/google-business-details.dto';
import { OptionalAuthGuard } from '../../../common/guards/optional-auth.guard';
import { GooglePlacesService } from '../../google-places/google-places.service';

@ApiTags('Businesses')
@UseGuards(OptionalAuthGuard)
@Controller('businesses')
export class BusinessPublicController {
  constructor(
    private readonly businessPublicService: BusinessPublicService,
    private readonly googlePlacesService: GooglePlacesService,
  ) {}
  @Get()
  @BusinessPublicGetBusinessesSwagger()
  async getBusinesses(@Query() query: GetBusinessesQueryDto, @CurrentUser() user?: User) {
    const result = await this.businessPublicService.getBusinesses(query, user?.id);
    return successResponse(result);
  }

  @Get('/place-details')
  @BusinessPublicGetGoogleBusinessDetailsSwagger()
  async getGoogleBusinessDetails(@Query() query: GoogleBusinessDetailsDto) {
    const result = await this.googlePlacesService.placeDetails(query.placeId, 'manual');
    return successResponse(result);
  }
}
