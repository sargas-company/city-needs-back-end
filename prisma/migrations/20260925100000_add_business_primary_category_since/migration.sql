-- AlterTable
-- When categoryId became the primary category; NULL while it is the one the business registered
-- with. The admin activity report counts needs of the primary category only from this moment on;
-- changeBusinessCategories copies the needs of the previous primary to need_business_exposures
-- before it replaces it.
--
-- No backfill: 20260924110000_move_businesses_to_subcategories already copied the needs of the
-- category each moved business left, and leaves every business on a subcategory with no needs
-- from before the move, so NULL is right for all of them.
ALTER TABLE "businesses" ADD COLUMN "primaryCategorySince" TIMESTAMP(3);
