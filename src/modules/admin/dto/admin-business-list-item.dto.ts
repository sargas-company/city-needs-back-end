import { ApiProperty } from '@nestjs/swagger';
import { BusinessStatus, ContactMethod, ServiceAreaType } from '@prisma/client';
import { BusinessVideoDto, FileDto } from 'src/modules/auth/dto/auth-me.dto';

export class AdminBusinessOwnerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  email!: string | null;

  @ApiProperty({ nullable: true })
  username!: string | null;

  @ApiProperty({ nullable: true })
  phone!: string | null;
}

export class AdminBusinessCategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;
}

export class AdminBusinessAddressDto {
  @ApiProperty()
  countryCode!: string;

  @ApiProperty()
  city!: string;

  @ApiProperty()
  state!: string;

  @ApiProperty()
  addressLine1!: string;

  @ApiProperty({ nullable: true })
  addressLine2!: string | null;

  @ApiProperty({ nullable: true })
  zip!: string | null;
}

export class AdminBusinessListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ enum: ContactMethod, nullable: true })
  preferredContactMethod!: ContactMethod | null;

  @ApiProperty({ enum: BusinessStatus })
  status!: BusinessStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({
    enum: ServiceAreaType,
    description:
      'RADIUS — the business serves needs within serviceRadiusKm of its own location. REMOTE — geography is ignored.',
  })
  serviceAreaType!: ServiceAreaType;

  @ApiProperty({
    description: 'Service radius in km. Ignored by matching while serviceAreaType is REMOTE.',
  })
  serviceRadiusKm!: number;

  @ApiProperty()
  acceptsLongDistance!: boolean;

  @ApiProperty()
  category!: AdminBusinessCategoryDto;

  @ApiProperty({ nullable: true })
  address!: AdminBusinessAddressDto | null;

  @ApiProperty({ type: FileDto, nullable: true })
  logo!: FileDto | null;

  @ApiProperty()
  owner!: AdminBusinessOwnerDto;

  @ApiProperty({ type: () => BusinessVideoDto, nullable: true })
  video!: BusinessVideoDto | null;
}
