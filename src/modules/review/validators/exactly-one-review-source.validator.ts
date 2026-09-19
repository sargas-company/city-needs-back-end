import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';

/**
 * A review is attached to exactly one completed transaction: a booking or a need.
 * Mirrors the `reviews_single_source` CHECK constraint so the client gets a 400
 * instead of a database error.
 */
@ValidatorConstraint({ name: 'ExactlyOneReviewSource', async: false })
export class ExactlyOneReviewSource implements ValidatorConstraintInterface {
  validate(_: unknown, args: ValidationArguments): boolean {
    const dto = args.object as { bookingId?: string | null; needId?: string | null };
    return (dto.bookingId != null) !== (dto.needId != null);
  }

  defaultMessage(): string {
    return 'Provide exactly one of bookingId or needId';
  }
}
