import { ApiProperty } from '@nestjs/swagger';

/**
 * Funnel over the delivery rows of one need.
 *
 * The statuses are a ladder (`ATTEMPTED → SENT → DELIVERED → OPENED`, sideways `FAILED`), so the
 * counters are cumulative: a row sitting in `OPENED` is counted in `sent` and `delivered` too.
 * Read them as "how far did this push get", not as a partition of the rows.
 */
export class AdminNeedNotificationStatsDto {
  @ApiProperty({
    description:
      'Businesses the need was matched to. Falls back to `matchedBusinessCount` when no ' +
      'delivery rows exist.',
  })
  attempted!: number;

  @ApiProperty({ description: 'Accepted by APNS/FCM for at least one device' })
  sent!: number;

  @ApiProperty({ description: 'Receipt confirmed by the app' })
  delivered!: number;

  @ApiProperty({ description: 'Push tapped by the owner' })
  opened!: number;

  @ApiProperty({ description: 'Could not be sent — see the per-recipient list for the reason' })
  failed!: number;

  @ApiProperty({
    description:
      'Whether delivery rows exist at all. `false` for needs created before delivery ' +
      'tracking shipped, and for needs whose matching pass has not run — the counters ' +
      'above then say nothing about what was actually sent.',
  })
  tracked!: boolean;
}
