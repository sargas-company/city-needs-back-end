-- DropForeignKey
ALTER TABLE "needs" DROP CONSTRAINT "needs_selectedOfferId_fkey";

-- AddForeignKey
ALTER TABLE "needs" ADD CONSTRAINT "needs_selectedOfferId_fkey" FOREIGN KEY ("selectedOfferId") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
