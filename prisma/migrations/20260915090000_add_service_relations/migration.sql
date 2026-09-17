-- CreateEnum
CREATE TYPE "ServiceRelationKind" AS ENUM ('RELATED', 'SUPPORTING');

-- CreateTable
-- No backfill and no seed: the dictionary starts empty and is filled from the admin panel.
CREATE TABLE "service_relations" (
    "id" TEXT NOT NULL,
    "sourceTerm" TEXT NOT NULL,
    "relatedTerm" TEXT NOT NULL,
    "kind" "ServiceRelationKind" NOT NULL DEFAULT 'RELATED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_relations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_relations_sourceTerm_relatedTerm_key" ON "service_relations"("sourceTerm", "relatedTerm");
