import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { RoutesService } from './routes.service';
import { Public } from '../../common/decorators/public.decorator';
import { SkipBusinessVerification } from '../../common/decorators/skip-business-verification.decorator';
import { successResponse } from '../../common/utils/response.util';

@ApiTags('Routes')
@Controller('routes')
@Public()
@SkipBusinessVerification()
export class RoutesController {
  constructor(private readonly routesService: RoutesService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Get route details with shapes' })
  async getRoute(@Param('id', ParseUUIDPipe) id: string) {
    const route = await this.routesService.findById(id);

    return successResponse({ data: route, message: 'Route retrieved' });
  }
}
