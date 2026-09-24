-- AlterTable
-- When the business last changed its categories after onboarding; NULL if it never has. Lets
-- need availability tell "the business moved to another category" apart from "it dropped the
-- service the need matched on" when a need it was told about stops matching it.
ALTER TABLE "businesses" ADD COLUMN "categoriesChangedAt" TIMESTAMP(3);
