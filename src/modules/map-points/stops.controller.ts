import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { GetArrivalsDto } from './dto/get-arrivals.dto';
import { StopsService } from './stops.service';
import { Public } from '../../common/decorators/public.decorator';
import { SkipBusinessVerification } from '../../common/decorators/skip-business-verification.decorator';
import { successResponse } from '../../common/utils/response.util';

@ApiTags('Stops')
@Controller('stops')
@Public()
@SkipBusinessVerification()
export class StopsController {
  constructor(private readonly stopsService: StopsService) {}

  @Get(':id/arrivals')
  @ApiOperation({ summary: 'Get upcoming arrivals at a stop' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'onlyActive', required: false, type: Boolean })
  async getArrivals(@Param('id', ParseUUIDPipe) id: string, @Query() dto: GetArrivalsDto) {
    const arrivals = await this.stopsService.getArrivals(id, dto.limit, dto.onlyActive);

    return successResponse({ data: arrivals, message: 'Arrivals retrieved' });
  }
}
