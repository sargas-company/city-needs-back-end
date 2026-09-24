import type { Logger } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';

/** Re-evaluates which active needs one business matches, after the business changed. */
export const NEED_REMATCH_BUSINESS_JOB = 'need-rematch-business';

/** Re-evaluates which businesses every active need matches, after the matching rules changed. */
export const NEED_REMATCH_ACTIVE_NEEDS_JOB = 'need-rematch-active-needs';

/** What a rematch of one business pushes about. */
export interface BusinessRematchOptions {
  /**
   * Push about needs the business newly matches (within the shared budget). True for changes to
   * its services, name or categories, false when it just became ACTIVE.
   */
  notifyNewMatches: boolean;
  /**
   * Also push about newly matched needs its own categories cover. Only a category change brings
   * those in; after a change to services or name they were in the feed all along. Ignored
   * without `notifyNewMatches`.
   */
  notifyCategoryMatches?: boolean;
}

export interface NeedRematchBusinessJobPayload extends Partial<BusinessRematchOptions> {
  businessId: string;
  // Both flags are absent on jobs queued before they existed, which is read as false.
}

/**
 * Sends the pushes a rematch run inside a request already reserved. The matching itself is
 * committed by then; the pushes go through the queue only because a push must never go out from
 * inside the transaction that reserves it.
 */
export const NEED_SERVICE_MATCH_PUSH_JOB = 'need-service-match-push';

export interface NeedServiceMatchPushJobPayload {
  businessId: string;
  ownerUserId: string;
  /** Newest first; their delivery rows are already written. */
  needIds: string[];
}

/**
 * Recomputes the match counters of needs whose matches a request-time rematch changed, when the
 * refresh right after it failed. A rematch cannot repair them: its matches are committed, so a
 * second run finds nothing changed and has no needs to refresh.
 */
export const NEED_REFRESH_MATCH_COUNTERS_JOB = 'need-refresh-match-counters';

export interface NeedRefreshMatchCountersJobPayload {
  needIds: string[];
}

/**
 * No `jobId`, so no deduplication: a job that is already running would swallow the next add
 * under the same id, and the change that add was queued for would never be evaluated. Every
 * trigger gets its own job instead. That is safe because a rematch is idempotent and the jobs
 * are serialized by a database lock (see `NeedMatchingService`), so the last one to run always
 * reads the latest state.
 */
const REMATCH_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 3000 },
  removeOnComplete: true,
  removeOnFail: 1000,
};

/**
 * Queues a rematch of one business. Call after the change has been committed, never from inside
 * its transaction.
 *
 * Errors are swallowed, like every other dispatch enqueue: a Redis hiccup must not fail the
 * write that has already happened.
 */
export async function queueBusinessRematch(
  queue: Queue,
  businessId: string,
  { notifyNewMatches, notifyCategoryMatches = false }: BusinessRematchOptions,
  logger: Logger,
): Promise<void> {
  try {
    await queue.add(
      NEED_REMATCH_BUSINESS_JOB,
      {
        businessId,
        notifyNewMatches,
        notifyCategoryMatches,
      } satisfies NeedRematchBusinessJobPayload,
      REMATCH_JOB_OPTIONS,
    );
  } catch (error: unknown) {
    logger.error(`Failed to queue need rematch for business ${businessId}: ${String(error)}`);
  }
}

/**
 * A single attempt: every push writes a notification row, so a retry after a partial run would
 * push the owner a second time about the needs already sent. A failed push is recorded on its
 * delivery row either way.
 */
const SERVICE_MATCH_PUSH_JOB_OPTIONS: JobsOptions = {
  attempts: 1,
  removeOnComplete: true,
  removeOnFail: 1000,
};

/** Queues the pushes a request-time rematch reserved. Same error rules as `queueBusinessRematch`. */
export async function queueServiceMatchPushes(
  queue: Queue,
  payload: NeedServiceMatchPushJobPayload,
  logger: Logger,
): Promise<void> {
  try {
    await queue.add(NEED_SERVICE_MATCH_PUSH_JOB, payload, SERVICE_MATCH_PUSH_JOB_OPTIONS);
  } catch (error: unknown) {
    logger.error(
      `Failed to queue service match pushes for business ${payload.businessId}: ${String(error)}`,
    );
  }
}

/** Queues a match counter refresh. Same rules as `queueBusinessRematch`: recomputing is idempotent. */
export async function queueMatchCountersRefresh(
  queue: Queue,
  needIds: string[],
  logger: Logger,
): Promise<void> {
  try {
    await queue.add(
      NEED_REFRESH_MATCH_COUNTERS_JOB,
      { needIds } satisfies NeedRefreshMatchCountersJobPayload,
      REMATCH_JOB_OPTIONS,
    );
  } catch (error: unknown) {
    logger.error(
      `Failed to queue match counter refresh for ${needIds.length} need(s): ${String(error)}`,
    );
  }
}

/** Queues a rematch of every active need. Same rules as `queueBusinessRematch`. */
export async function queueActiveNeedsRematch(queue: Queue, logger: Logger): Promise<void> {
  try {
    await queue.add(NEED_REMATCH_ACTIVE_NEEDS_JOB, {}, REMATCH_JOB_OPTIONS);
  } catch (error: unknown) {
    logger.error(`Failed to queue need rematch for active needs: ${String(error)}`);
  }
}
