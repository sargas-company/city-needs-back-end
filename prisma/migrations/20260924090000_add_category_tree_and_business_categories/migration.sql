-- Two-level category tree and the business <-> category link table.
-- Schema only: the tree itself and the link rows are filled by the following migrations.

-- AlterTable
-- parentId: NULL for a top-level category. The tree is two levels deep.
-- isSelectable: false keeps the category in search and filters but hides it from signup.
ALTER TABLE "categories" ADD COLUMN     "isSelectable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "parentId" TEXT;

-- CreateTable
-- Every category a business is found under, the primary one (businesses."categoryId") included.
-- No constraint on the parent on purpose: the "same section" rule lives in service validation.
CREATE TABLE "business_categories" (
    "businessId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,

    CONSTRAINT "business_categories_pkey" PRIMARY KEY ("businessId","categoryId")
);

-- CreateIndex
-- Leading categoryId serves the "who is in this category" search.
CREATE INDEX "business_categories_categoryId_businessId_idx" ON "business_categories"("categoryId", "businessId");

-- CreateIndex
CREATE INDEX "categories_parentId_idx" ON "categories"("parentId");

-- AddForeignKey
-- RESTRICT: deleting a parent must not silently promote its children to the top level.
ALTER TABLE "categories" ADD CONSTRAINT "categories_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_categories" ADD CONSTRAINT "business_categories_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_categories" ADD CONSTRAINT "business_categories_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
