import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GamificationEventType } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

const MAX_METADATA_SIZE = 4096;
const MAX_METADATA_DEPTH = 5;

function checkDepth(value: unknown, maxDepth: number, current = 0): boolean {
  if (current > maxDepth) return false;
  if (value === null || typeof value !== 'object') return true;
  if (Array.isArray(value)) {
    return value.every((item) => checkDepth(item, maxDepth, current + 1));
  }
  return Object.values(value).every((v) => checkDepth(v, maxDepth, current + 1));
}

function SafeJsonMetadata(
  maxBytes: number,
  maxDepth: number,
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'safeJsonMetadata',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) return true;
          if (!checkDepth(value, maxDepth)) return false;
          return JSON.stringify(value).length <= maxBytes;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must not exceed ${maxBytes} bytes or ${maxDepth} levels of nesting`;
        },
      },
    });
  };
}

export class ProcessEventDto {
  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  userId!: string;

  @ApiProperty({ enum: GamificationEventType })
  @IsEnum(GamificationEventType)
  eventType!: GamificationEventType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  @SafeJsonMetadata(MAX_METADATA_SIZE, MAX_METADATA_DEPTH)
  metadata?: Record<string, unknown>;
}
