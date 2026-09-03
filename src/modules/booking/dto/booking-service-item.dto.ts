// src/modules/booking/dto/booking-service-item.dto.ts
import { ApiProperty } from '@nestjs/swagger';

export class BookingServiceItemDto {
  @ApiProperty({
    example: 'service-uuid',
    description:
      'Business service id (business_services.id) — pass it back as serviceIds when asking ' +
      'for availability or rescheduling. Not the booking line-item id.',
  })
  id!: string;

  @ApiProperty({ example: 'Haircut' })
  name!: string;

  @ApiProperty({ example: 500 })
  price!: number;

  @ApiProperty({ example: 30, description: 'Duration in minutes' })
  duration!: number;
}
