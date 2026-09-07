// src/common/decorators/trim.decorator.ts
import { Transform } from 'class-transformer';

/**
 * Trims surrounding whitespace off a string value before validation runs,
 * so a whitespace-only input collapses to '' and fails @IsNotEmpty().
 * Non-string values are passed through untouched for the type validators to reject.
 */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

/**
 * Same as @Trim(), but a whitespace-only value becomes undefined instead of ''.
 * For optional fields where a blank value must be ignored rather than rejected.
 */
export const TrimToUndefined = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  });
