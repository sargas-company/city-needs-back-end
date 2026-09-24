import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiProperty({ nullable: true, description: 'S3 URL for category image' })
  imageUrl!: string | null;

  @ApiProperty({ nullable: true, description: 'Hex color for card background' })
  bgColor!: string | null;

  @ApiProperty()
  requiresVerification!: boolean;

  @ApiProperty({ nullable: true })
  gracePeriodHours!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'null for a top-level category. The tree is two levels deep.',
  })
  parentId!: string | null;

  @ApiProperty({
    description:
      'false hides the category from selection at signup; it stays in search and filters.',
  })
  isSelectable!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Noun phrase for the rotating search placeholder, article included ("a Realtor", "Cleaning"). ' +
      'Rendered as "need <placeholderLabel>". null means the category is not shown in the rotation.',
  })
  placeholderLabel?: string | null;
}
