-- AlterTable
-- When categoryId became the primary category; NULL while it is the one the business registered
-- with. The admin activity report counts needs of the primary category only from this moment on;
-- changeBusinessCategories copies the needs of the previous primary to need_business_exposures
-- before it replaces it.
ALTER TABLE "businesses" ADD COLUMN "primaryCategorySince" TIMESTAMP(3);

-- Backfill. 20260924110000_move_businesses_to_subcategories moved businesses off the six
-- categories that became sections onto a subcategory, without that copy. Their old needs kept the
-- section as their category, so the report stopped counting them the moment the business left it:
-- needs it saw in its feed but was never pushed about dropped out of needsReceived.
--
-- Such a business is one on a subcategory of those six sections that is not one of the four
-- lowered rows (realtors, mortgage-brokers, photographers, cleaning): those kept their id, so a
-- business on one was never on the section, and every other subcategory is new -- whoever sits
-- on it came from the section. Its primaryCategorySince stays NULL: the subcategory has no needs
-- from before the move.
--
-- The copy is the category half of the report (buildNeedReceivedInCategorySql) with the section
-- as the category and no primaryCategorySince bound, author guard included. createdAt is the
-- first moment the business could have seen the need, as in changeBusinessCategories.
INSERT INTO "need_business_exposures" ("needId", "businessId", "createdAt")
SELECT n."id", b."id", GREATEST(n."createdAt", b."createdAt")
  FROM "businesses" b
  JOIN "categories" leaf ON leaf."id" = b."categoryId"
  JOIN "categories" section ON section."id" = leaf."parentId"
  LEFT JOIN "locations" l ON l."businessId" = b."id"
  JOIN "needs" n ON n."categoryId" = section."id"
 WHERE section."slug" IN (
         'home-contractors', 'hotel-restaurant', 'tax-accounting', 'marketing-media',
         'transportation-delivery', 'beauty-personal-care'
       )
   AND leaf."slug" NOT IN ('realtors', 'mortgage-brokers', 'photographers', 'cleaning')
   AND n."userId" <> b."ownerUserId"
   AND n."expiresAt" > b."createdAt"
   AND (
     EXISTS (
       SELECT 1
         FROM (
           SELECT h."serviceAreaType", h."serviceRadiusKm", h."lat", h."lng", h."validFrom",
                  LEAD(h."validFrom") OVER (
                    ORDER BY h."validFrom", h."createdAt", h."id"
                  ) AS "validTo"
             FROM "business_service_area_history" h
            WHERE h."businessId" = b."id"
         ) area
        WHERE area."validFrom" < LEAST(n."inProgressAt", n."closedAt", n."expiresAt")
          AND (area."validTo" IS NULL OR area."validTo" > n."createdAt")
          AND (
            area."serviceAreaType" = 'REMOTE'
            OR 6371 * acos(LEAST(1.0, GREATEST(-1.0,
                 cos(radians(area."lat")) * cos(radians(n."lat")) * cos(radians(n."lng") - radians(area."lng"))
                 + sin(radians(area."lat")) * sin(radians(n."lat"))
               ))) <= area."serviceRadiusKm"
          )
     )
     OR (
       NOT EXISTS (
         SELECT 1 FROM "business_service_area_history" h WHERE h."businessId" = b."id"
       )
       AND (
         b."serviceAreaType" = 'REMOTE'
         OR 6371 * acos(LEAST(1.0, GREATEST(-1.0,
              cos(radians(l."lat")) * cos(radians(n."lat")) * cos(radians(n."lng") - radians(l."lng"))
              + sin(radians(l."lat")) * sin(radians(n."lat"))
            ))) <= b."serviceRadiusKm"
       )
     )
   )
ON CONFLICT DO NOTHING;
