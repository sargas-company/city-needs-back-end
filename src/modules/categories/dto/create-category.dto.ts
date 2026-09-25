import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Leaves `undefined` alone but lets `null` reach the validators, so non-nullable fields reject it. */
const unlessUndefined = () => ValidateIf((_, value) => value !== undefined);

export const CATEGORY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class CreateCategoryDto {
  @ApiProperty({ example: 'Plumbing' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @ApiPropertyOptional({
    description:
      'Stable identifier the apps link by. Derived from the title when omitted; cannot be ' +
      'changed later.',
    example: 'plumbing',
  })
  @unlessUndefined()
  @Matches(CATEGORY_SLUG_PATTERN, {
    message: 'slug must be lowercase letters and digits separated by single hyphens',
  })
  @MaxLength(100)
  slug?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'S3 URL for category image' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  imageUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Hex color for card background' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  bgColor?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Noun phrase for the rotating search placeholder, article included ("a Plumber"). ' +
      'null keeps the category out of the rotation.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  placeholderLabel?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Parent category; null or omitted makes a top-level category.',
  })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({
    default: true,
    description:
      'false hides the category from selection at signup; it stays in search and filters.',
  })
  @unlessUndefined()
  @IsBoolean()
  isSelectable?: boolean;

  @ApiPropertyOptional({ default: false })
  @unlessUndefined()
  @IsBoolean()
  requiresVerification?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Hours a business may use the app before its verification is approved. null gives no ' +
      'grace at all.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  gracePeriodHours?: number | null;
}
