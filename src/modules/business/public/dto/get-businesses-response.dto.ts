// src/modules/business/public/dto/get-businesses-response.dto.ts
import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';

import { BusinessCardDto } from './business-card.dto';
import { BusinessesCursorMetaDto } from './businesses-cursor-meta.dto';
import { ExternalBusinessDto } from '../../../google-places/dto/external-business.dto';

@ApiExtraModels(BusinessCardDto, ExternalBusinessDto)
export class GetBusinessesResponseDto {
  @ApiProperty({
    description:
      'Mixed list of CN businesses (source: "cn") and, when CN results are scarce, external Google-sourced businesses (source: "google") placed first.',
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(BusinessCardDto) },
        { $ref: getSchemaPath(ExternalBusinessDto) },
      ],
    },
  })
  data!: Array<BusinessCardDto | ExternalBusinessDto>;

  @ApiProperty({ type: BusinessesCursorMetaDto })
  meta!: BusinessesCursorMetaDto;
}
