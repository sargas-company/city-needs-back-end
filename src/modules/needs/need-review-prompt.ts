/**
 * Review prompts for completed needs: one push when the user completes the need, then
 * reminders from the need-feedback cron until the user reviews, dismisses, or hits the cap.
 */

/** Total prompts per need, including the one sent on completion. */
export const REVIEW_PROMPT_MAX = 3;

/** Minimum gap between two prompts for the same need, and between two reminders to one user. */
export const REVIEW_PROMPT_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const reviewRequestBody = (businessName: string): string =>
  `Your Need with ${businessName} was completed. Share your experience to help other CITY NEEDS users.`;
