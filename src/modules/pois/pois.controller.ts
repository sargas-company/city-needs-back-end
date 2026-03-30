import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from 'src/common/decorators/public.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { successResponse } from 'src/common/utils/response.util';

import { GetPoisQueryDto } from './dto/get-pois-query.dto';
import { PoiDetailDto, PoisListResponseDto } from './dto/poi-response.dto';
import { PoisService } from './pois.service';

@ApiTags('POIs')
@Controller('pois')
@Public()
@SkipBusinessVerification()
export class PoisController {
  constructor(private readonly poisService: PoisService) {}

  @Get()
  @ApiOperation({ summary: 'Get list of POIs with optional filtering' })
  @ApiQuery({
    name: 'minLat',
    required: false,
    type: Number,
    description: 'Min latitude (-90 to 90)',
  })
  @ApiQuery({
    name: 'maxLat',
    required: false,
    type: Number,
    description: 'Max latitude (-90 to 90)',
  })
  @ApiQuery({
    name: 'minLng',
    required: false,
    type: Number,
    description: 'Min longitude (-180 to 180)',
  })
  @ApiQuery({
    name: 'maxLng',
    required: false,
    type: Number,
    description: 'Max longitude (-180 to 180)',
  })
  @ApiResponse({ status: 200, type: PoisListResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid bounding box (wrong order or too large)' })
  async findMany(@Query() query: GetPoisQueryDto) {
    const { data, total } = await this.poisService.findMany(query);

    return successResponse({
      data,
      total,
      offset: query.offset ?? 0,
      limit: query.limit ?? 20,
      message: 'POIs retrieved successfully',
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single POI by ID' })
  @ApiParam({ name: 'id', description: 'POI ID' })
  @ApiResponse({ status: 200, type: PoiDetailDto })
  @ApiResponse({ status: 404, description: 'POI not found' })
  async findOne(@Param('id') id: string) {
    const poi = await this.poisService.findOne(id);

    return successResponse({
      data: poi,
      message: 'POI retrieved successfully',
    });
  }
}
