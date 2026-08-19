import { ApiProperty } from '@nestjs/swagger';
import { NeedStatus } from '@prisma/client';

export class AdminNeedCategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;
}

export class AdminNeedUserAddressDto {
  @ApiProperty()
  city!: string;
}

export class AdminNeedUserDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  username!: string | null;

  @ApiProperty({ nullable: true })
  email!: string | null;

  @ApiProperty({ nullable: true })
  phone!: string | null;

  @ApiProperty({ type: AdminNeedUserAddressDto, nullable: true })
  address!: AdminNeedUserAddressDto | null;
}

export class AdminNeedListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: NeedStatus })
  status!: NeedStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({
    nullable: true,
    description:
      'Businesses matched at creation time. `null` for needs created before matching was recorded.',
  })
  matchedBusinessCount!: number | null;

  @ApiProperty({ type: AdminNeedCategoryDto })
  category!: AdminNeedCategoryDto;

  @ApiProperty({ type: AdminNeedUserDto })
  user!: AdminNeedUserDto;
}
