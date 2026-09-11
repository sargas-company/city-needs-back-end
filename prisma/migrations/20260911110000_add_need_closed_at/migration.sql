-- AlterTable
ALTER TABLE "needs" ADD COLUMN "closedAt" TIMESTAMP(3);

-- Backfill: for a need that is no longer active, `updatedAt` is the closest thing we have to
-- the moment it stopped being reachable. It is an approximation -- unrelated writes such as
-- feedbackPromptSentAt move it too -- but it is bounded by the need's own lifetime and beats
-- leaving the column NULL, which the report would read as "reachable until it expired".
--
-- Active needs keep NULL: they have not closed, so their window still ends at expiresAt.
UPDATE "needs"
   SET "closedAt" = "updatedAt"
 WHERE status NOT IN ('OPEN', 'MATCHED', 'BUSINESS_RESPONDED');
