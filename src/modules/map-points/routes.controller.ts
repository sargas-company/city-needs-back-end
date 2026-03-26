import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { RoutesService } from './routes.service';
import { SkipBusinessVerification } from '../../common/decorators/skip-business-verification.decorator';
import { DbUserAuthGuard } from '../../common/guards/db-user-auth.guard';
import { successResponse } from '../../common/utils/response.util';

@ApiTags('Routes')
@Controller('routes')
@UseGuards(DbUserAuthGuard)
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
