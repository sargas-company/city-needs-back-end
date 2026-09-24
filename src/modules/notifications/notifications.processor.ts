import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import {
  BookingStatus,
  BusinessStatus,
  DevicePlatform,
  NeedNoMatchReason,
  NeedNotificationFailure,
  NeedNotificationSource,
  NeedNotificationStatus,
  NeedStatus,
  NotificationType,
  Prisma,
  ServiceAreaType,
} from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { ApnsService } from 'src/apns/apns.service';
import { withinServiceAreaSql } from 'src/common/sql/geo-distance.sql';
import { chunkArray } from 'src/common/utils/array.util';
import { FirebaseService } from 'src/firebase/firebase.service';
import { NEED_ACTIVE_STATUSES } from 'src/modules/needs/need-status.constants';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  buildCategoryMatchSql,
  buildNeedBusinessMatchSql,
  businessOffersCategoryWhere,
} from './need-business-match.sql';
import {
  NEED_REFRESH_MATCH_COUNTERS_JOB,
  NEED_REMATCH_ACTIVE_NEEDS_JOB,
  NEED_REMATCH_BUSINESS_JOB,
  NEED_SERVICE_MATCH_PUSH_JOB,
  NeedRefreshMatchCountersJobPayload,
  NeedRematchBusinessJobPayload,
  NeedServiceMatchPushJobPayload,
} from './need-matching.jobs';
import { NeedMatchingService } from './need-matching.service';
import { NOTIFICATION_TEMPLATES } from './notification.templates';
import { NotificationsService } from './notifications.service';
import { MailService } from '../mail/mail.service';

const FCM_MAX_TOKENS = 500;

/**
 * How many pushes one service-area expansion is allowed to send.
 *
 * A business that widens 20 km -> 100 km can become eligible for a long tail of needs at once,
 * and one push per need would arrive as a burst the owner reads as spam. The newest needs win
 * the cap; the rest stay visible in the business feed, which has no cap of its own.
 *
 * Deliberately not applied to the match counters: a need this business now reaches counts as
 * matched whether or not a push fitted into the cap, otherwise the admin report would under-
 * report matches the business can plainly see.
 */
export const SERVICE_AREA_PUSH_CAP = 10;

/**
 * Safety ceiling on how many needs one expansion may even look at. Switching to REMOTE makes
 * every active need of the category reachable, and the counter update below must stay a
 * bounded piece of work.
 */
const SERVICE_AREA_MAX_NEEDS = 500;

export interface NotificationJobPayload {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface BookingReminderJobPayload {
  bookingId: string;
  reminderKey: string;
}

export interface ReelDispatchJobPayload {
  reelId: string;
  businessId: string;
}

export interface ReelBatchJobPayload {
  reelId: string;
  businessId: string;
  userIds: string[];
}

export interface NeedCreatedDispatchJobPayload {
  needId: string;
  lat: number;
  lng: number;
  categoryId: string;
  /**
   * Author of the need -- their own business is kept out of the fan-out, so a business owner
   * never gets pushed their own need. Optional because jobs queued before this field existed
   * may still be sitting in Redis; those simply skip the exclusion.
   */
  authorUserId?: string;
}

/**
 * One matched business and the owner who receives the push on its behalf.
 * The business travels with the owner because the delivery row is keyed by it.
 */
export interface NeedNotificationRecipient {
  ownerUserId: string;
  businessId: string;
}

export interface NeedCreatedBatchJobPayload {
  needId: string;
  recipients: NeedNotificationRecipient[];
}

export interface ServiceAreaExpandedDispatchJobPayload {
  businessId: string;
  /**
   * When the change took effect, ISO-8601, matching the `validFrom` of the history row it wrote.
   *
   * The one thing the payload has to carry, and it carries an instant rather than a radius: the
   * job's job is to tell needs this business has already had in reach from needs it has not, and
   * that is a question about the past, not about a distance. It is the cut-off that separates
   * the history preceding this change from the change itself — and from any later one, so a
   * second save landing while this job is queued cannot make its own area count as already
   * served.
   */
  changedAt: string;
}

/**
 * What one `sendPush` call achieved, for callers that record delivery telemetry.
 * `ok` means at least one device on any platform was accepted by APNS or FCM;
 * anything else carries the reason the owner was not reached.
 */
export type PushOutcome =
  | { ok: true; sentDeviceCount: number }
  | { ok: false; reason: NeedNotificationFailure; detail?: string };

/** One rejected device, already classified, collected while fanning out to both platforms. */
type PushFailure = { reason: NeedNotificationFailure; detail?: string };

@Processor('notifications', {
  concurrency: 5,
})
export class NotificationsProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebaseService: FirebaseService,
    private readonly apnsService: ApnsService,
    private readonly mailService: MailService,
    // Only for `emitCreated`: rows this processor writes itself have to reach the user's
    // open sockets exactly like the ones `sendToUser` writes.
    private readonly notificationsService: NotificationsService,
    private readonly needMatching: NeedMatchingService,

    @InjectQueue('notifications')
    private readonly notificationQueue: Queue,
  ) {
    super();
  }

  async process(
    job: Job<
      | NotificationJobPayload
      | BookingReminderJobPayload
      | ReelDispatchJobPayload
      | ReelBatchJobPayload
      | NeedCreatedDispatchJobPayload
      | NeedCreatedBatchJobPayload
      | ServiceAreaExpandedDispatchJobPayload
      | NeedRematchBusinessJobPayload
      | NeedServiceMatchPushJobPayload
      | NeedRefreshMatchCountersJobPayload
    >,
  ): Promise<void> {
    switch (job.name) {
      case 'booking-reminder':
        await this.processBookingReminder(job as Job<BookingReminderJobPayload>);
        return;
      case 'reel-notification-dispatch':
        await this.processReelDispatch(job as Job<ReelDispatchJobPayload>);
        return;
      case 'reel-notification-batch':
        await this.processReelBatch(job as Job<ReelBatchJobPayload>);
        return;
      case 'need-created-dispatch':
        await this.processNeedCreatedDispatch(job as Job<NeedCreatedDispatchJobPayload>);
        return;
      case 'need-created-batch':
        await this.processNeedCreatedBatch(job as Job<NeedCreatedBatchJobPayload>);
        return;
      case 'service-area-expanded-dispatch':
        await this.processServiceAreaExpandedDispatch(
          job as Job<ServiceAreaExpandedDispatchJobPayload>,
        );
        return;
      case NEED_REMATCH_BUSINESS_JOB:
        await this.processBusinessRematch(job as Job<NeedRematchBusinessJobPayload>);
        return;
      case NEED_REMATCH_ACTIVE_NEEDS_JOB:
        await this.needMatching.rematchActiveNeeds();
        return;
      case NEED_SERVICE_MATCH_PUSH_JOB:
        await this.processServiceMatchPush(job as Job<NeedServiceMatchPushJobPayload>);
        return;
      case NEED_REFRESH_MATCH_COUNTERS_JOB:
        await this.processMatchCountersRefresh(job as Job<NeedRefreshMatchCountersJobPayload>);
        return;
      default:
        break;
    }

    const { userId, type, title, body, data } = job.data as NotificationJobPayload;

    await this.sendPush(userId, { title, body, type, data });
  }

  private async processBookingReminder(job: Job<BookingReminderJobPayload>): Promise<void> {
    const { bookingId, reminderKey } = job.data;

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, userId: true, status: true },
    });

    if (!booking) {
      this.logger.warn(`Booking ${bookingId} not found, skipping reminder ${reminderKey}`);
      return;
    }

    if (booking.status === BookingStatus.CANCELLED) {
      this.logger.log(`Booking ${bookingId} is cancelled, skipping reminder ${reminderKey}`);
      return;
    }

    const template = NOTIFICATION_TEMPLATES[NotificationType.BOOKING_REMINDER];
    let notificationId: string;

    try {
      const created = await this.prisma.notification.create({
        data: {
          userId: booking.userId,
          type: NotificationType.BOOKING_REMINDER,
          title: template.title,
          body: template.body,
          data: { bookingId, reminderKey },
        },
      });
      notificationId = created.id;
      this.notificationsService.emitCreated({
        userId: booking.userId,
        notificationId,
        type: NotificationType.BOOKING_REMINDER,
      });
    } catch (error: unknown) {
      this.logger.error(
        `Failed to create reminder notification for booking ${bookingId}: ${String(error)}`,
      );
      return;
    }

    await this.sendPush(booking.userId, {
      title: template.title,
      body: template.body,
      type: NotificationType.BOOKING_REMINDER,
      data: { bookingId, reminderKey, notificationId },
    });

    this.logger.log(`Reminder ${reminderKey} sent for booking ${bookingId}`);
  }

  private async processReelDispatch(job: Job<ReelDispatchJobPayload>): Promise<void> {
    const { reelId, businessId } = job.data;

    const savedBusinesses = await this.prisma.savedBusiness.findMany({
      where: { businessId },
      select: { userId: true },
    });

    const userIds = savedBusinesses.map((sb) => sb.userId);

    if (userIds.length === 0) {
      this.logger.log(`No saved users for business ${businessId}, skipping reel notification`);
      return;
    }

    const batches = chunkArray(userIds, 100);

    for (let i = 0; i < batches.length; i++) {
      try {
        await this.notificationQueue.add(
          'reel-notification-batch',
          {
            reelId,
            businessId,
            userIds: batches[i],
          } satisfies ReelBatchJobPayload,
          {
            jobId: `reel-notification-${reelId}-batch-${i}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );
      } catch (error: unknown) {
        this.logger.error(
          `Failed to create reel batch job ${i} for reel ${reelId}: ${String(error)}`,
        );
      }
    }

    this.logger.log(
      `Reel ${reelId}: dispatched ${batches.length} batch(es) for ${userIds.length} user(s)`,
    );
  }

  private async processReelBatch(job: Job<ReelBatchJobPayload>): Promise<void> {
    const { reelId, businessId, userIds } = job.data;

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { name: true },
    });

    if (!business) {
      this.logger.warn(`Business ${businessId} not found, skipping reel batch`);
      return;
    }

    // Deduplicate: skip users who already got a reel notification from this business in the last 15 min
    const cooldownMs = 15 * 60 * 1000;
    const since = new Date(Date.now() - cooldownMs);

    const recentlyNotified = await this.prisma.notification.findMany({
      where: {
        userId: { in: userIds },
        type: NotificationType.REEL_FROM_SAVED_BUSINESS,
        data: { path: ['businessId'], equals: businessId },
        createdAt: { gte: since },
      },
      select: { userId: true },
    });

    const recentlyNotifiedSet = new Set(recentlyNotified.map((n) => n.userId));
    const eligibleUserIds = userIds.filter((id) => !recentlyNotifiedSet.has(id));

    if (eligibleUserIds.length === 0) {
      this.logger.log(
        `Reel batch skipped: all ${userIds.length} user(s) already notified for business ${businessId}`,
      );
      return;
    }

    if (recentlyNotifiedSet.size > 0) {
      this.logger.log(
        `Reel batch: skipped ${recentlyNotifiedSet.size} recently notified user(s) for business ${businessId}`,
      );
    }

    const title = `${business.name}`;
    const body = `${business.name} posted a new reel`;
    const pushData = { reelId, businessId };

    for (const userId of eligibleUserIds) {
      try {
        const created = await this.prisma.notification.create({
          data: {
            userId,
            type: NotificationType.REEL_FROM_SAVED_BUSINESS,
            title,
            body,
            data: pushData,
          },
        });

        this.notificationsService.emitCreated({
          userId,
          notificationId: created.id,
          type: NotificationType.REEL_FROM_SAVED_BUSINESS,
        });

        await this.sendPush(userId, {
          title,
          body,
          type: NotificationType.REEL_FROM_SAVED_BUSINESS,
          data: { ...pushData, notificationId: created.id },
        });
      } catch (error: unknown) {
        this.logger.error(`Failed to notify user ${userId} for reel ${reelId}: ${String(error)}`);
      }
    }

    this.logger.log(`Reel batch completed: ${eligibleUserIds.length} user(s) for reel ${reelId}`);
  }

  private async processNeedCreatedDispatch(job: Job<NeedCreatedDispatchJobPayload>): Promise<void> {
    const { needId, lat, lng, categoryId, authorUserId } = job.data;

    // One row per business: `Business.ownerUserId` and `Location.businessId` are both unique,
    // so the join cannot fan a business out into several rows. A business matching both by
    // category and by a related term is still one row -- the match is a WHERE predicate, see
    // `buildNeedBusinessMatchSql`.
    //
    // `maxRadiusKm` is the widest radius among the businesses this pass reached -- the same
    // value on every row, hence the window function rather than a second query. REMOTE
    // businesses are filtered out of it: their stored radius plays no part in matching, so
    // letting it into a "how far did we reach" number would be a lie. All-REMOTE matches leave
    // it NULL, which is the honest answer.
    type NearbyBusinessRow = {
      businessId: string;
      ownerUserId: string;
      maxRadiusKm: number | null;
    };

    // The author's own business never matches their own need: no push, no delivery row, and no
    // place in `matchedBusinessCount`. Same rule the marketplace feed and `createOffer` enforce.
    const excludeAuthorCondition = authorUserId
      ? Prisma.sql`AND b."ownerUserId" <> ${authorUserId}`
      : Prisma.empty;

    // Read here rather than carried in the payload: jobs already sitting in Redis have no
    // description, and an admin re-dispatch re-queues the original payload. Not caught — nothing
    // has been written yet, so a failed read is a clean BullMQ retry, while matching on the
    // category alone would silently under-notify.
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { description: true },
    });
    const [related] = await this.needMatching.resolveRelatedTerms([need?.description ?? ''], {
      strict: false,
    });

    const rows = await this.prisma.$queryRaw<NearbyBusinessRow[]>`
      SELECT b.id AS "businessId", b."ownerUserId",
             MAX(b."serviceRadiusKm") FILTER (WHERE b."serviceAreaType" <> 'REMOTE') OVER ()
               AS "maxRadiusKm"
      FROM businesses b
      JOIN locations l ON l."businessId" = b.id
      WHERE ${buildNeedBusinessMatchSql(Prisma.sql`${categoryId}`, related)}
        AND b.status = 'ACTIVE'
        ${excludeAuthorCondition}
        AND ${withinServiceAreaSql(
          { lat: Prisma.raw('l.lat'), lng: Prisma.raw('l.lng') },
          { lat: Prisma.sql`${lat}`, lng: Prisma.sql`${lng}` },
          {
            type: Prisma.raw('b."serviceAreaType"'),
            radiusKm: Prisma.raw('b."serviceRadiusKm"'),
          },
        )}
    `;

    // Recorded before the zero-match early return: needs with no match must still be reported.
    // A failure here must not abort the push dispatch — reaching business owners outweighs the
    // admin-panel column, and a BullMQ retry rewrites the same values.
    try {
      const noMatchReason = rows.length === 0 ? await this.resolveNoMatchReason(categoryId) : null;

      // Not "the radius we searched" anymore -- there is no single one. This is the widest
      // service area that could have reached this need: among the matched businesses when there
      // are any, otherwise across every active business of the category, which is the form the
      // no-match admin alert reports it in.
      const matchRadiusKm =
        rows.length > 0
          ? (rows[0]?.maxRadiusKm ?? null)
          : await this.resolveWidestServiceRadiusKm(categoryId);

      await this.prisma.need.update({
        where: { id: needId },
        data: {
          matchedBusinessCount: rows.length,
          matchRadiusKm,
          matchedAt: new Date(),
          noMatchReason,
          // Zero matches leave the need OPEN on purpose: nobody was reached, so it keeps
          // waiting until `expiresAt`. No status guard is needed here — this job runs seconds
          // after creation, when the need is still OPEN, and a BullMQ retry rewrites the same
          // value.
          ...(rows.length > 0 && { status: NeedStatus.MATCHED }),
        },
      });
    } catch (error: unknown) {
      this.logger.error(`Failed to store match result for need ${needId}: ${String(error)}`);
    }

    const recipients: NeedNotificationRecipient[] = rows.map((r) => ({
      ownerUserId: r.ownerUserId,
      businessId: r.businessId,
    }));

    // What the marketplace feed reads to show this need to a business outside its category. Same
    // failure policy as the delivery rows below: logged, never allowed to stop the pushes.
    try {
      await this.needMatching.recordMatches(
        this.prisma,
        recipients.map((recipient) => ({ needId, businessId: recipient.businessId })),
      );
    } catch (error: unknown) {
      this.logger.error(`Failed to record business matches for need ${needId}: ${String(error)}`);
    }

    // Every matched business gets its row before any batch job can run, so the batch only ever
    // moves an existing row forward. `skipDuplicates` keeps a BullMQ retry from re-seeding rows
    // whose outcome is already recorded, and a failure here must not abort the dispatch: reaching
    // business owners outweighs the telemetry, exactly as for the match result above.
    if (recipients.length > 0) {
      try {
        await this.prisma.needNotificationDelivery.createMany({
          data: recipients.map((recipient) => ({
            needId,
            businessId: recipient.businessId,
            source: NeedNotificationSource.NEED_CREATED,
          })),
          skipDuplicates: true,
        });
      } catch (error: unknown) {
        this.logger.error(
          `Failed to seed notification deliveries for need ${needId}: ${String(error)}`,
        );
      }
    }

    // Queued, not awaited: the alert has its own retrying mail queue, and a SendGrid outage
    // must not fail this job and re-run the whole push fan-out.
    void this.mailService.sendAdminNewNeedAlert(needId).catch((error: unknown) => {
      this.logger.error(`Failed to queue admin alert for need ${needId}: ${String(error)}`);
    });

    if (rows.length === 0) {
      this.logger.log(`No nearby businesses found for need ${needId}`);

      // Queued the same way as the alert above: the no-match mail is an extra, and a mail
      // failure must not re-run a dispatch that has already done its work.
      void this.mailService.sendAdminNoMatchAlert(needId).catch((error: unknown) => {
        this.logger.error(`Failed to queue no-match alert for need ${needId}: ${String(error)}`);
      });

      return;
    }

    const batches = chunkArray(recipients, 100);

    for (let i = 0; i < batches.length; i++) {
      try {
        await this.notificationQueue.add(
          'need-created-batch',
          { needId, recipients: batches[i] } satisfies NeedCreatedBatchJobPayload,
          {
            jobId: `need-created-${needId}-batch-${i}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );
      } catch (error: unknown) {
        this.logger.error(
          `Failed to create need-created batch job ${i} for need ${needId}: ${String(error)}`,
        );
      }
    }

    this.logger.log(
      `Need ${needId}: dispatched ${batches.length} batch(es) for ${recipients.length} business owner(s)`,
    );
  }

  /**
   * Rematches one business and pushes about the needs the rematch reserved for it.
   *
   * The matching and the reservation happen in `NeedMatchingService`, inside its locked
   * transaction; only the sending happens here, after that transaction has committed — a push
   * cannot be rolled back, so it must never go out for a reservation that might be.
   */
  private async processBusinessRematch(job: Job<NeedRematchBusinessJobPayload>): Promise<void> {
    const { businessId, notifyNewMatches = false, notifyCategoryMatches = false } = job.data;

    const result = await this.needMatching.rematchBusiness(businessId, {
      notifyNewMatches,
      notifyCategoryMatches,
    });

    if (!result) {
      return;
    }

    await this.notifyOwnerAboutNeeds(result.needIdsToNotify, {
      ownerUserId: result.ownerUserId,
      businessId: result.businessId,
    });
  }

  /**
   * Pushes about the needs a request-time rematch reserved (`NotificationsService
   * .rematchBusinessNow`). The reservation is committed, so this only sends.
   */
  private async processServiceMatchPush(job: Job<NeedServiceMatchPushJobPayload>): Promise<void> {
    const { businessId, ownerUserId, needIds } = job.data;

    await this.notifyOwnerAboutNeeds(needIds, { ownerUserId, businessId });
  }

  /**
   * Retries a counter refresh that failed right after a request-time rematch. Throws when it
   * fails again, so BullMQ retries it.
   */
  private async processMatchCountersRefresh(
    job: Job<NeedRefreshMatchCountersJobPayload>,
  ): Promise<void> {
    const { needIds } = job.data;

    const refreshed = await this.needMatching.refreshMatchCounters(needIds, { strict: true });

    if (!refreshed) {
      throw new Error(`Match counter refresh failed for ${needIds.length} need(s)`);
    }
  }

  /** One push per reserved need, in the order given — newest first. */
  private async notifyOwnerAboutNeeds(
    needIds: string[],
    recipient: NeedNotificationRecipient,
  ): Promise<void> {
    for (const needId of needIds) {
      await this.notifyOwnerAboutNeed(needId, recipient);
    }
  }

  /**
   * Narrows down why the radius query came back empty, from the broadest cause to the narrowest:
   * every counter is only reached when the previous one did find businesses, so the first zero
   * is the reason. Runs once per unmatched need, on existing indexes.
   *
   * "In the category" is the category half of matching: a need on a whole section counts the
   * businesses of its subcategories, and additional categories count as much as the primary --
   * on `Business.categoryId` alone a section-level need would always read as having nobody.
   */
  private async resolveNoMatchReason(categoryId: string): Promise<NeedNoMatchReason> {
    const offersCategory = businessOffersCategoryWhere(categoryId);
    const inCategory = await this.prisma.business.count({ where: offersCategory });
    if (inCategory === 0) {
      return NeedNoMatchReason.NO_BUSINESS_IN_CATEGORY;
    }

    const active = await this.prisma.business.count({
      where: { ...offersCategory, status: BusinessStatus.ACTIVE },
    });
    if (active === 0) {
      return NeedNoMatchReason.NO_ACTIVE_BUSINESS;
    }

    const located = await this.prisma.business.count({
      where: { ...offersCategory, status: BusinessStatus.ACTIVE, location: { isNot: null } },
    });
    if (located === 0) {
      return NeedNoMatchReason.NO_LOCATION;
    }

    return NeedNoMatchReason.OUT_OF_RADIUS;
  }

  /**
   * Widest radius offered by any active business of the category, or `null` when there is none.
   *
   * Only reached on a zero-match dispatch, where the matching query returned no row to read the
   * window aggregate off.
   */
  private async resolveWidestServiceRadiusKm(categoryId: string): Promise<number | null> {
    // REMOTE excluded for the same reason as in the window aggregate above.
    const { _max } = await this.prisma.business.aggregate({
      where: {
        ...businessOffersCategoryWhere(categoryId),
        status: BusinessStatus.ACTIVE,
        serviceAreaType: { not: ServiceAreaType.REMOTE },
      },
      _max: { serviceRadiusKm: true },
    });

    return _max.serviceRadiusKm;
  }

  private async processNeedCreatedBatch(job: Job<NeedCreatedBatchJobPayload>): Promise<void> {
    const { needId, recipients } = job.data;

    for (const recipient of recipients) {
      await this.notifyOwnerAboutNeed(needId, recipient);
    }

    this.logger.log(
      `Need created batch completed: ${recipients.length} business owner(s) for need ${needId}`,
    );
  }

  /**
   * Writes and sends one NEED_CREATED_NEARBY notification, then records what became of it.
   *
   * The single place a business owner is told about a need, shared by the need-created fan-out
   * and the service-area backfill: two copies of this would drift, and the client cannot tell
   * which path produced the row it is holding.
   *
   * Expects the `NeedNotificationDelivery` row for the pair to exist already — both callers
   * create it before calling, which is what keeps a retry from sending twice.
   */
  private async notifyOwnerAboutNeed(
    needId: string,
    { ownerUserId: userId, businessId }: NeedNotificationRecipient,
  ): Promise<void> {
    const template = NOTIFICATION_TEMPLATES[NotificationType.NEED_CREATED_NEARBY];

    let notificationId: string;

    try {
      const created = await this.prisma.notification.create({
        data: {
          userId,
          type: NotificationType.NEED_CREATED_NEARBY,
          title: template.title,
          body: template.body,
          data: { needId },
        },
      });
      notificationId = created.id;
      this.notificationsService.emitCreated({
        userId,
        notificationId,
        type: NotificationType.NEED_CREATED_NEARBY,
      });
    } catch (error: unknown) {
      this.logger.error(
        `Failed to notify business owner ${userId} for need ${needId}: ${String(error)}`,
      );
      await this.recordDeliveryOutcome(needId, businessId, {
        status: NeedNotificationStatus.FAILED,
        failureReason: NeedNotificationFailure.INTERNAL_ERROR,
        failureDetail: String(error),
      });
      return;
    }

    let outcome: PushOutcome;
    try {
      outcome = await this.sendPush(userId, {
        title: template.title,
        body: template.body,
        type: NotificationType.NEED_CREATED_NEARBY,
        data: { needId, notificationId },
      });
    } catch (error: unknown) {
      // `sendPush` swallows provider errors itself, so anything thrown here is on our side
      // (the device or unread-count query), not a verdict from APNS or FCM.
      this.logger.error(
        `Failed to notify business owner ${userId} for need ${needId}: ${String(error)}`,
      );
      outcome = {
        ok: false,
        reason: NeedNotificationFailure.INTERNAL_ERROR,
        detail: String(error),
      };
    }

    await this.recordDeliveryOutcome(
      needId,
      businessId,
      outcome.ok
        ? { status: NeedNotificationStatus.SENT, sentAt: new Date(), notificationId }
        : {
            status: NeedNotificationStatus.FAILED,
            failureReason: outcome.reason,
            failureDetail: outcome.detail,
            notificationId,
          },
    );
  }

  /**
   * Backfills NEED_CREATED_NEARBY pushes after a business widens its service area.
   *
   * The mirror image of `processNeedCreatedDispatch`: that one runs from one need out to every
   * business, this one from one business out to every need it can now reach. Sharing the
   * direction would not work — re-running the need-created dispatch would push the same need at
   * every business already told about it.
   *
   * The new area is read here rather than taken from the payload: a second save can land while
   * this job is still queued, and acting on the value that triggered it would dispatch on an
   * area the business no longer has. The old radius does travel in the payload — it is settled
   * history by then, and it is what says which needs are actually news.
   *
   * Scope is the ring between the two: a business hears about what its widening brought into
   * reach, never about the needs that were sitting in its area all along.
   *
   * Reaches needs of any category the business offers, its own or one of its related services,
   * matched exactly like the need-created dispatch matches them (`NeedMatchingService`).
   */
  private async processServiceAreaExpandedDispatch(
    job: Job<ServiceAreaExpandedDispatchJobPayload>,
  ): Promise<void> {
    const { businessId, changedAt } = job.data;

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        ownerUserId: true,
        status: true,
        serviceAreaType: true,
        serviceRadiusKm: true,
        location: { select: { lat: true, lng: true } },
      },
    });

    if (!business) {
      this.logger.warn(`Business ${businessId} not found, skipping service area backfill`);
      return;
    }

    // The same two gates the need-created fan-out applies from its side: `status = 'ACTIVE'`
    // and an inner join to `locations`. A business failing either is not reached by a new need
    // either, and a push about a need its own feed refuses to show would be a dead end — the
    // feed answers "Business location is not set" rather than listing it.
    if (business.status !== BusinessStatus.ACTIVE || !business.location) {
      this.logger.log(
        `Business ${businessId} is not eligible for matching, skipping service area backfill`,
      );
      return;
    }

    const businessPoint = {
      lat: Prisma.sql`${business.location.lat}`,
      lng: Prisma.sql`${business.location.lng}`,
    };
    const changedAtDate = new Date(changedAt);
    const needPoint = { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') };

    // Inside the new area, and never inside any area this business held while the need was
    // alive. That second half is a question about the past, which is why it is answered against
    // the service-area history rather than against a single previous radius.
    //
    // Each history row is paired with the instant the next one replaced it, so a row disqualifies
    // a need only if it both covered the need's point and was still in force after the need
    // existed. A radius of 20 km that was narrowed to 1 km before the need was even posted has
    // never had that need in reach, and the need is news despite falling inside the old figure.
    //
    // Leaning on the delivery rows for this instead would be wrong in the other direction: a
    // newly created business has none at all, so "no row yet" would read every need already
    // sitting in its marketplace as newly reachable and push the lot on the first radius change.
    // The delivery check stays underneath as the duplicate guard it actually is: retries, two
    // expansions racing, or the need-created fan-out reaching the same pair first.
    //
    // Every category, because a need from another category can match through a related service;
    // whether it does is decided below, per need. Needs of the business's own categories come
    // first so the ceiling can never push out a need it would have matched before related
    // services existed.
    //
    // The author exclusion is the self-deal rule the need-created dispatch applies.
    type CandidateNeedRow = {
      id: string;
      categoryId: string;
      description: string;
      createdAt: Date;
    };

    const candidates = await this.prisma.$queryRaw<CandidateNeedRow[]>`
      SELECT n.id, n."categoryId", n.description, n."createdAt"
        FROM needs n
       WHERE n.status::text IN (${Prisma.join(NEED_ACTIVE_STATUSES)})
         AND n."userId" <> ${business.ownerUserId}
         AND n."expiresAt" > now()
         AND ${withinServiceAreaSql(businessPoint, needPoint, {
           type: Prisma.sql`${business.serviceAreaType}`,
           radiusKm: Prisma.sql`${business.serviceRadiusKm}`,
         })}
         AND NOT EXISTS (
           SELECT 1
             FROM (
               SELECT h."serviceAreaType", h."serviceRadiusKm", h.lat, h.lng,
                      -- The instant this row stopped applying: the next change, or this one for
                      -- the row still in force when it happened.
                      COALESCE(
                        LEAD(h."validFrom") OVER (ORDER BY h."validFrom", h.id),
                        ${changedAtDate}
                      ) AS "until"
                 FROM business_service_area_history h
                WHERE h."businessId" = ${business.id}
                  AND h."validFrom" < ${changedAtDate}
             ) past
            WHERE n."createdAt" < past."until"
              -- A RADIUS row with no point covers nothing: the comparison goes NULL and the row
              -- drops out, which is right — the business had no service area back then.
              AND ${withinServiceAreaSql(
                { lat: Prisma.raw('past.lat'), lng: Prisma.raw('past.lng') },
                needPoint,
                {
                  type: Prisma.raw('past."serviceAreaType"'),
                  radiusKm: Prisma.raw('past."serviceRadiusKm"'),
                },
              )}
         )
         AND NOT EXISTS (
           SELECT 1
             FROM need_notification_deliveries d
            WHERE d."needId" = n.id
              AND d."businessId" = ${business.id}
         )
       ORDER BY ${buildCategoryMatchSql(Prisma.raw('n."categoryId"'), Prisma.sql`${business.id}`)} DESC,
                n."createdAt" DESC
       LIMIT ${SERVICE_AREA_MAX_NEEDS}
    `;

    if (candidates.length === SERVICE_AREA_MAX_NEEDS) {
      this.logger.warn(
        `Business ${businessId}: service area backfill hit the ${SERVICE_AREA_MAX_NEEDS}-need ceiling — ` +
          `needs beyond it keep their existing match counters`,
      );
    }

    // Strict: a dictionary that cannot be read fails the job here, before anything is written,
    // instead of quietly narrowing the backfill to the business's own category.
    const related = await this.needMatching.resolveRelatedTerms(
      candidates.map((need) => need.description),
      { strict: true },
    );
    const categoryReach = await this.needMatching.loadCategoryReach(this.prisma, business.id);
    const offered = await this.needMatching.findNeedsOfferedBy(
      this.prisma,
      { id: business.id, categoryReach },
      candidates.map((need, i) => ({
        id: need.id,
        categoryId: need.categoryId,
        related: related[i],
      })),
    );

    // Newest first, so that the push cap below spends itself on the needs most likely to still
    // be worth answering.
    const needs = candidates
      .filter((need) => offered.has(need.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    if (needs.length === 0) {
      this.logger.log(
        `Business ${businessId}: the widened area brought nothing into reach that was not already there`,
      );
      return;
    }

    const needIds = needs.map((need) => need.id);

    // Every need this business now reaches, not just the ones a push fits in — both the match
    // rows and the counters. The rows are what keeps a need past the cap in the business's feed
    // when it comes from another category; the counters say how many businesses a need found,
    // and the business is one of them whether or not its owner was pushed about it.
    try {
      await this.needMatching.recordMatches(
        this.prisma,
        needIds.map((needId) => ({ needId, businessId: business.id })),
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to record business matches for business ${businessId}: ${String(error)}`,
      );
    }

    await this.needMatching.refreshMatchCounters(needIds, { strict: true });

    if (needs.length > SERVICE_AREA_PUSH_CAP) {
      this.logger.warn(
        `Business ${businessId}: ${needs.length} newly reachable need(s) after the service area change, ` +
          `notifying the ${SERVICE_AREA_PUSH_CAP} most recent, ${needs.length - SERVICE_AREA_PUSH_CAP} not pushed`,
      );
    }

    let notified = 0;

    for (const needId of needIds.slice(0, SERVICE_AREA_PUSH_CAP)) {
      // The delivery row doubles as the lock. The unique index on (needId, businessId) turns a
      // race with the need-created fan-out over the same pair, or a retry of this job after a
      // partial run, into a rejected insert instead of a second push.
      try {
        await this.prisma.needNotificationDelivery.create({
          data: {
            needId,
            businessId: business.id,
            source: NeedNotificationSource.SERVICE_AREA_EXPANDED,
          },
        });
      } catch (error: unknown) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          continue;
        }

        this.logger.error(
          `Failed to seed notification delivery for need ${needId}, business ${businessId}: ${String(error)}`,
        );
        continue;
      }

      await this.notifyOwnerAboutNeed(needId, {
        ownerUserId: business.ownerUserId,
        businessId: business.id,
      });
      notified += 1;
    }

    this.logger.log(
      `Service area backfill completed for business ${businessId}: ${notified} notification(s) sent, ` +
        `${needIds.length} need(s) rematched`,
    );
  }

  /**
   * Moves one delivery row off `ATTEMPTED` to the outcome the send produced.
   *
   * Guarded by the current status so a BullMQ retry cannot walk a row backwards: a push already
   * confirmed as delivered or opened by the device keeps that status. Telemetry is the lesser
   * duty here — a write that fails is logged and the fan-out carries on.
   */
  private async recordDeliveryOutcome(
    needId: string,
    businessId: string,
    data: Prisma.NeedNotificationDeliveryUncheckedUpdateManyInput,
  ): Promise<void> {
    try {
      await this.prisma.needNotificationDelivery.updateMany({
        where: { needId, businessId, status: NeedNotificationStatus.ATTEMPTED },
        data,
      });
    } catch (error: unknown) {
      this.logger.error(
        `Failed to record notification delivery for need ${needId}, business ${businessId}: ${String(error)}`,
      );
    }
  }

  /**
   * Fans a push out to every device of a user and reports what came of it.
   *
   * Callers that only need the side effect ignore the return value; the need-created
   * dispatch uses it to record why a business owner was, or was not, reached.
   * Invalid tokens are still cleaned up here, in the same order as before.
   */
  private async sendPush(
    userId: string,
    payload: {
      title: string;
      body: string;
      type: string;
      data?: Record<string, string>;
    },
  ): Promise<PushOutcome> {
    const [devices, unreadCount] = await Promise.all([
      // A device switched off in the app keeps its row but gets nothing. When every device is
      // off this reports NO_DEVICE, which is what the delivery telemetry should see anyway.
      this.prisma.device.findMany({ where: { userId, pushEnabled: true } }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

    if (devices.length === 0) {
      this.logger.warn(`No devices found for user ${userId}`);
      return { ok: false, reason: NeedNotificationFailure.NO_DEVICE };
    }

    const iosDevices = devices.filter((d) => d.platform === DevicePlatform.IOS);
    const androidDevices = devices.filter((d) => d.platform === DevicePlatform.ANDROID);

    const notification = { title: payload.title, body: payload.body };
    const pushData: Record<string, string> = {
      type: payload.type,
      ...(payload.data ?? {}),
    };
    const allInvalidTokens: string[] = [];
    const failures: PushFailure[] = [];
    let sentDeviceCount = 0;

    // iOS → APNS (direct)
    if (iosDevices.length > 0) {
      if (this.apnsService.isConfigured()) {
        const iosTokens = iosDevices.map((d) => d.token);
        try {
          const result = await this.apnsService.sendMulticast(
            iosTokens,
            notification,
            pushData,
            unreadCount,
          );
          this.logger.log(`APNS: ${result.successCount} success, ${result.failureCount} failed`);
          allInvalidTokens.push(...result.invalidTokens);
          sentDeviceCount += result.successCount;

          const invalidTokenSet = new Set(result.invalidTokens);
          for (const sendResult of result.results) {
            if (sendResult.success) continue;

            if (invalidTokenSet.has(sendResult.token)) {
              failures.push({
                reason: NeedNotificationFailure.INVALID_TOKEN,
                detail: sendResult.error,
              });
            } else if (sendResult.statusCode === undefined) {
              // No HTTP status means we never got an answer: timeout or a dead connection,
              // not a verdict from Apple about this message.
              failures.push({
                reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
                detail: sendResult.error,
              });
            } else {
              failures.push({
                reason: NeedNotificationFailure.PROVIDER_REJECTED,
                detail: sendResult.error,
              });
            }
          }
        } catch (error: unknown) {
          this.logger.error(`APNS multicast failed for user ${userId}: ${String(error)}`);
          failures.push({
            reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
            detail: String(error),
          });
        }
      } else {
        this.logger.warn('APNS not configured - skipping iOS push notifications');
        failures.push({
          reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
          detail: 'APNS is not configured',
        });
      }
    }

    // Android → FCM
    if (androidDevices.length > 0) {
      const allAndroidTokens = androidDevices.map((d) => d.token);

      for (let i = 0; i < allAndroidTokens.length; i += FCM_MAX_TOKENS) {
        const tokens = allAndroidTokens.slice(i, i + FCM_MAX_TOKENS);

        try {
          const response = await this.firebaseService.getMessaging().sendEachForMulticast({
            tokens,
            notification,
            data: pushData,
            android: {
              notification: {
                sound: 'default',
                notificationCount: unreadCount,
              },
            },
          });

          this.logger.log(`FCM: ${response.successCount} success, ${response.failureCount} failed`);
          sentDeviceCount += response.successCount;

          response.responses.forEach((resp, idx) => {
            if (resp.error) {
              const code = resp.error.code;
              if (
                code === 'messaging/invalid-registration-token' ||
                code === 'messaging/registration-token-not-registered'
              ) {
                allInvalidTokens.push(tokens[idx]);
                failures.push({
                  reason: NeedNotificationFailure.INVALID_TOKEN,
                  detail: code,
                });
              } else {
                this.logger.error(`FCM failed for token ${tokens[idx]}: ${resp.error.message}`);
                failures.push({
                  reason: NeedNotificationFailure.PROVIDER_REJECTED,
                  detail: `${code}: ${resp.error.message}`,
                });
              }
            }
          });
        } catch (error: unknown) {
          this.logger.error(`FCM multicast failed for user ${userId}: ${String(error)}`);
          failures.push({
            reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
            detail: String(error),
          });
        }
      }
    }

    // Cleanup invalid tokens from both platforms
    if (allInvalidTokens.length > 0) {
      try {
        await this.prisma.device.deleteMany({
          where: { token: { in: allInvalidTokens } },
        });
        this.logger.log(`Removed ${allInvalidTokens.length} invalid device token(s)`);
      } catch (error: unknown) {
        this.logger.error(`Failed to cleanup invalid tokens: ${String(error)}`);
      }
    }

    if (sentDeviceCount > 0) {
      return { ok: true, sentDeviceCount };
    }

    return { ok: false, ...this.summarizePushFailures(failures) };
  }

  /**
   * Boils per-device rejections down to the one reason worth showing.
   *
   * Order matters: dead tokens only explain the failure when every device was dead, and a
   * provider outage outranks a per-message rejection because it is the transient one — a
   * rejection is about this push, an outage is about all of them.
   */
  private summarizePushFailures(failures: PushFailure[]): PushFailure {
    if (failures.length === 0) {
      // Devices existed, yet no platform branch produced a verdict — treat as an outage
      // rather than claiming the push was rejected.
      return {
        reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
        detail: 'No push provider handled the message',
      };
    }

    if (failures.every((f) => f.reason === NeedNotificationFailure.INVALID_TOKEN)) {
      return failures[0];
    }

    return (
      failures.find((f) => f.reason === NeedNotificationFailure.PROVIDER_UNAVAILABLE) ??
      failures.find((f) => f.reason === NeedNotificationFailure.PROVIDER_REJECTED) ??
      failures[0]
    );
  }

  async onModuleDestroy() {
    await this.worker.close();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.log(`Job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
