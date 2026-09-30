-- The id becomes a uuid like every other table's, and the sequence it was moves to its own
-- column, "seq", which keeps ordering rows with the same validFrom in the order the trigger
-- wrote them. Those ties are real: a status change blocked behind a concurrent one is lifted to
-- the latest validFrom by the trigger (see businesses_record_status), so the two rows share it,
-- and a random uuid would order them at random.
--
-- The existing rows keep their sequence values as "seq", so their order is unchanged; each gets
-- a fresh uuid. The trigger needs no change: it names neither column, and both have defaults.

-- AlterTable
ALTER TABLE "business_status_history" DROP CONSTRAINT "business_status_history_pkey";
ALTER TABLE "business_status_history" RENAME COLUMN "id" TO "seq";
ALTER SEQUENCE "business_status_history_id_seq" RENAME TO "business_status_history_seq_seq";
ALTER TABLE "business_status_history" ADD COLUMN "id" TEXT NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "business_status_history" ADD CONSTRAINT "business_status_history_pkey" PRIMARY KEY ("id");
