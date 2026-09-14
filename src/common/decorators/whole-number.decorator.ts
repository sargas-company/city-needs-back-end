// src/common/decorators/whole-number.decorator.ts
import { Transform } from 'class-transformer';

const WHOLE_NUMBER_REGEX = /^\d+$/;

/**
 * Converts a query-string value to a number only when it is written as plain digits.
 * Unlike @Type(() => Number), it does not let through what Number() happens to parse —
 * '1e3', '0x10', ' 12 ', or '' (which Number() turns into 0). Anything else is passed
 * through untouched for @IsInt() to reject, so '1.2.3' or '1.5' fails validation.
 */
export const ToWholeNumber = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && WHOLE_NUMBER_REGEX.test(value) ? Number(value) : value,
  );
