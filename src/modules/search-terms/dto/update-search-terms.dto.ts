import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

export class UpdateSearchTermsDto {
  @ApiProperty({
    description:
      'Raw textarea text (one word per line) or an array of words. ' +
      'Replaces the whole list; an empty value clears it.',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'services\nstudio\nsalon',
  })
  // The admin panel sends the textarea as one string; wrapping it here keeps a
  // single validated shape without a second DTO.
  @Transform(({ value }): unknown => (typeof value === 'string' ? [value] : value))
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  @MaxLength(200, { each: true })
  terms!: string[];
}
