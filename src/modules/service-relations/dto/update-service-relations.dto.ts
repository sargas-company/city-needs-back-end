import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, MaxLength, ValidateNested } from 'class-validator';

export class ServiceRelationGroupDto {
  @ApiProperty({
    description: 'Search term the group is attached to',
    example: 'basement renovation',
  })
  @IsString()
  @MaxLength(200)
  sourceTerm!: string;

  @ApiProperty({
    description: 'Contractors able to complete the same need. Shown in search as "More options".',
    type: [String],
    example: ['basement finishing', 'general contractor', 'drywall'],
  })
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @MaxLength(200, { each: true })
  related!: string[];

  @ApiProperty({
    description: 'Work done alongside or after the job (cross-selling). Never shown in search.',
    type: [String],
    example: ['electrician', 'plumber', 'flooring'],
  })
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @MaxLength(200, { each: true })
  supporting!: string[];
}

export class UpdateServiceRelationsDto {
  @ApiProperty({
    description: 'The whole dictionary. Replaces what is stored; an empty array clears it.',
    type: [ServiceRelationGroupDto],
  })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ServiceRelationGroupDto)
  groups!: ServiceRelationGroupDto[];
}
