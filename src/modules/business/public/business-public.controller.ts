import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { successResponse } from 'src/common/utils/response.util';

import { BusinessPublicService } from './business-public.service';
import {
  BusinessPublicGetBusinessesSwagger,
  BusinessPublicGetGoogleBusinessDetailsSwagger,
  InviteExternalBusinessSwagger,
} from './business-public.swagger';
import { GetBusinessesQueryDto } from './dto/get-businesses-query.dto';
import { GoogleBusinessDetailsDto } from './dto/google-business-details.dto';
import { InviteExternalBusinessDto } from './dto/invite-external-business.dto';
import { DbUserAuthGuard } from '../../../common/guards/db-user-auth.guard';
import { OptionalAuthGuard } from '../../../common/guards/optional-auth.guard';
import { GooglePlacesService } from '../../google-places/google-places.service';
import { SmsService } from '../../sms/sms.service';

@ApiTags('Businesses')
@UseGuards(OptionalAuthGuard)
@Controller('businesses')
export class BusinessPublicController {
  constructor(
    private readonly businessPublicService: BusinessPublicService,
    private readonly googlePlacesService: GooglePlacesService,
    private readonly smsService: SmsService,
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
    const result = await this.googlePlacesService.placeDetails(query.placeId);
    return successResponse(result);
  }

  @Post('/external/invite')
  @UseGuards(DbUserAuthGuard)
  @InviteExternalBusinessSwagger()
  async inviteExternalBusiness(@Body() body: InviteExternalBusinessDto) {
    await this.smsService.sendBusinessInviteSms(body.phoneNumber, body.placeId);
    return successResponse(null);
  }
}
