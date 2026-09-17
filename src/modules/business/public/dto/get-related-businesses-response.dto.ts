import { ApiProperty } from '@nestjs/swagger';

import { BusinessCardDto } from './business-card.dto';

export class GetRelatedBusinessesResponseDto {
  @ApiProperty({
    description:
      'CN businesses matching terms related to the search, never including excluded ids. Empty when the dictionary does not cover the search.',
    type: [BusinessCardDto],
  })
  data!: BusinessCardDto[];
}
