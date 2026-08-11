-- CreateTable
CREATE TABLE "generic_search_terms" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generic_search_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "generic_search_terms_term_key" ON "generic_search_terms"("term");

-- Seed the terms that were previously hardcoded in
-- src/modules/business/public/query/generic-search-terms.ts, so search keeps
-- behaving exactly as before this table existed.
INSERT INTO "generic_search_terms" ("id", "term", "updatedAt")
SELECT gen_random_uuid(), t, CURRENT_TIMESTAMP
FROM unnest(ARRAY[
  'service', 'services', 'studio', 'salon', 'shop', 'store',
  'center', 'centre', 'company', 'professional', 'best'
]) AS t
ON CONFLICT ("term") DO NOTHING;
