-- Moves businesses onto leaf categories and fills business_categories.
-- Spec: docs/business-subcategories/06-category-mapping.md, sections 3-6.
--
-- Runs after the tree is built. Businesses on the four lowered rows (realtors,
-- mortgage-brokers, photographers, cleaning) already moved with the row and need nothing.
-- What is left: businesses on the six rows that became parents, which must go to a leaf.
--
-- Businesses are matched by id, never by name: production names differ from the client's
-- list in case and punctuation, and an owner may rename a business between the run on the
-- production copy and the run on production. The name is only used as a check that the id
-- was pasted against the right business.
--
-- needs and user_categories are not touched: their categories either stayed top-level or
-- moved with the lowered row.
--
-- Every business that changes category keeps the needs it received through the old one: they
-- are copied to need_business_exposures first (step 4), as changeBusinessCategories does for a
-- move made in the app. That covers the businesses leaving one of the six sections and the ones
-- leaving `other` alike.

-- 1. The 25 businesses from the client's list, production ids.
-- name_key is the production name lowercased with everything but letters and digits removed.
CREATE TEMP TABLE "_business_leaf_map" (
    "businessId"   TEXT PRIMARY KEY,
    "nameKey"      TEXT NOT NULL,
    "primarySlug"  TEXT NOT NULL,
    "extraSlug"    TEXT
);

INSERT INTO "_business_leaf_map" ("businessId", "nameKey", "primarySlug", "extraSlug")
VALUES
    ('35ff2834-1991-4ce4-88c1-2eefb93ff1e8', 'papajohns',                         'pizza-restaurant',            NULL),
    ('db928d72-4457-450a-922d-c1627bb5f57f', 'yshandymansolutions',               'handyman',                    NULL),
    ('12f24528-f393-4e15-ada2-82fbae1445b8', 'pkfinancial',                       'financial-advisor',           NULL),
    ('618b5ea4-6815-4ec6-86ec-d77053d07ec7', 'jesramcourierservicesltd',          'courier-services',            NULL),
    ('df7b417d-5047-465e-870e-f8a4712a8b00', 'sunnysideconstruction',             'general-contractor',          'home-renovations'),
    -- Moved with the photographers row, only the second subcategory is new.
    ('bd0058e3-f382-400a-984e-3504808e67a7', 'clipnjoyprod',                      'photographers',               'videography'),
    -- Moved with the realtors row.
    ('836ab33f-f054-4cbb-bdfe-f460b83f60d8', 'joeldyckjdrealestate',              'realtors',                    NULL),
    ('e447b145-c569-4a74-9529-ff9489673526', 'zionnliquordelivery',               'liquor-delivery',             NULL),
    ('a5b53d5e-db01-4c2f-85c8-1dbee76b1c7e', 'burnabydigitalmedia',               'digital-marketing',           'web-development'),
    ('59f87a2d-5e53-448f-bf2c-0e01fb6524ea', 'brudermedia',                       'media-production',            NULL),
    ('54b1aafc-8d8b-4854-92e3-df998089a2c1', 'marietamiedemarmt',                 'massage-therapy',             NULL),
    ('3c5bc55a-ff22-4fe3-812a-52cf7fefeb20', 'snowanddandy',                      'snow-removal',                'landscaping'),
    ('29b86bc2-7b73-450d-9202-49775c40dcaf', 'wcontractingroofing',               'roofing',                     NULL),
    ('01af6794-38ce-46c1-82f2-9d5dc5fa2ffc', 'tpaigejewelry',                     'jewelry-accessories',         NULL),
    ('fc70d240-5cf1-48f8-9eec-c23512a035fe', 'pestinpeace',                       'pest-control',                NULL),
    ('fb18916a-60fe-4c8b-8207-36b65bd2ca89', 'multicarebenefits',                 'insurance-employee-benefits', NULL),
    ('deb33f5c-3b18-42ca-a2a0-d4ee2457e550', 'attaboytransport',                  'freight-transport',           NULL),
    ('de8dffc8-e514-42bd-9ed2-4a013ff0c114', 'ltflanestilefloorltd',              'flooring-tile-installation',  NULL),
    ('c0ce6db2-23b0-47ff-9f4e-84596170a326', 'suchismakeoverstudio',              'makeup-artist',               NULL),
    -- Moved with the mortgage-brokers row.
    ('a887295b-0c76-4825-a953-22b05e8c3ae5', 'jhustinerafaelmortgageprofessional', 'mortgage-brokers',           NULL),
    ('a454e382-473e-4840-96a4-f45be00413b4', 'elitluxproperty',                   'property-maintenance',        NULL),
    -- Moved with the realtors row.
    ('a12f62d0-f1f9-4e1d-97af-a775cc6009e5', 'dhrutidesai',                       'realtors',                    NULL),
    ('7d393123-b7b6-4c05-b425-675f27c0d61c', 'hariomtvservices',                  'tv-streaming-services',       NULL),
    ('56ba2477-5423-4524-904e-c52f3b740764', 'varahitaxservices',                 'tax-preparation-accounting',  NULL),
    ('0537da48-afb2-4b93-8846-5db88b8b3ef2', 'restezzzymattressesinc',            'mattresses-furniture',        'bedroom-furniture');

-- 2. Default leaf for a business still on a row that became a parent. On production this
-- covers the two unnamed businesses on home-contractors (confirmed: Handyman) and anything
-- registered between the production dump and the deploy; on local and empty databases it
-- is what moves the seeded businesses.
CREATE TEMP TABLE "_parent_default_leaf" (
    "parentSlug" TEXT PRIMARY KEY,
    "leafSlug"   TEXT NOT NULL
);

INSERT INTO "_parent_default_leaf" ("parentSlug", "leafSlug")
VALUES
    ('home-contractors',        'handyman'),
    ('hotel-restaurant',        'pizza-restaurant'),
    ('tax-accounting',          'tax-preparation-accounting'),
    ('marketing-media',         'media-production'),
    ('transportation-delivery', 'local-delivery'),
    ('beauty-personal-care',    'makeup-artist');

-- 3. Checks before anything is written.
DO $$
DECLARE
    bad_slug   text;
    mismatched text;
BEGIN
    -- Every target must exist and be a leaf, otherwise a business lands on a parent.
    SELECT s.slug INTO bad_slug
    FROM (
        SELECT "primarySlug" AS slug FROM "_business_leaf_map"
        UNION SELECT "extraSlug" FROM "_business_leaf_map" WHERE "extraSlug" IS NOT NULL
        UNION SELECT "leafSlug" FROM "_parent_default_leaf"
    ) s
    LEFT JOIN "categories" c ON c."slug" = s.slug
    WHERE c."id" IS NULL
       OR EXISTS (SELECT 1 FROM "categories" ch WHERE ch."parentId" = c."id")
    LIMIT 1;

    IF bad_slug IS NOT NULL THEN
        RAISE EXCEPTION 'Business migration: target category "%" is missing or has children', bad_slug;
    END IF;

    -- A mapped id may be missing: local databases are partial imports of production and an
    -- empty one has nothing. But a missing id whose business is there under that name means
    -- the id is wrong, and the business would silently fall through to a default leaf.
    SELECT string_agg(m."nameKey", ', ') INTO mismatched
    FROM "_business_leaf_map" m
    WHERE NOT EXISTS (SELECT 1 FROM "businesses" b WHERE b."id" = m."businessId")
      AND EXISTS (
          SELECT 1 FROM "businesses" b
          WHERE lower(regexp_replace(coalesce(b."name", ''), '[^a-zA-Z0-9]', '', 'g')) = m."nameKey"
      );

    IF mismatched IS NOT NULL THEN
        RAISE EXCEPTION 'Business migration: mapped id not found for existing business: %', mismatched;
    END IF;

    -- An id pasted against the wrong row.
    SELECT string_agg(m."nameKey" || ' <> ' || coalesce(b."name", ''), ', ') INTO mismatched
    FROM "_business_leaf_map" m
    JOIN "businesses" b ON b."id" = m."businessId"
    WHERE lower(regexp_replace(coalesce(b."name", ''), '[^a-zA-Z0-9]', '', 'g')) <> m."nameKey";

    IF mismatched IS NOT NULL THEN
        RAISE EXCEPTION 'Business migration: id does not match the business name: %', mismatched;
    END IF;
END $$;

-- 4. Needs received through the category each moving business is about to leave. Without this
-- the admin report's needsReceived and the need match counters stop counting them: both count
-- the category half against the current primary category only, and after the move no need
-- sits on the new one. Moving: a business from the list whose target differs from its current
-- category (step 5), or one still on a section (step 6).
--
-- The predicate is the category half of the report (buildNeedReceivedInCategorySql) with the
-- current category and no primaryCategorySince bound -- the column does not exist yet, and every
-- business is still on the category it registered with. Author guard included. createdAt is the
-- first moment the business could have seen the need, as in changeBusinessCategories.
INSERT INTO "need_business_exposures" ("needId", "businessId", "createdAt")
SELECT n."id", b."id", GREATEST(n."createdAt", b."createdAt")
  FROM "businesses" b
  LEFT JOIN "locations" l ON l."businessId" = b."id"
  JOIN "needs" n ON n."categoryId" = b."categoryId"
 WHERE (
         EXISTS (
           SELECT 1
             FROM "_business_leaf_map" m
             JOIN "categories" c ON c."slug" = m."primarySlug"
            WHERE m."businessId" = b."id"
              AND c."id" <> b."categoryId"
         )
         OR EXISTS (
           SELECT 1
             FROM "_parent_default_leaf" d
             JOIN "categories" parent ON parent."slug" = d."parentSlug"
            WHERE parent."id" = b."categoryId"
         )
       )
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

-- 5. The client's list.
UPDATE "businesses" b
SET "categoryId" = c."id"
FROM "_business_leaf_map" m
JOIN "categories" c ON c."slug" = m."primarySlug"
WHERE b."id" = m."businessId"
  AND b."categoryId" <> c."id";

-- 6. Everyone else still on a parent.
UPDATE "businesses" b
SET "categoryId" = leaf."id"
FROM "_parent_default_leaf" d
JOIN "categories" parent ON parent."slug" = d."parentSlug"
JOIN "categories" leaf ON leaf."slug" = d."leafSlug"
WHERE b."categoryId" = parent."id";

-- 7. Link table: the primary category first, so every business has at least one row.
INSERT INTO "business_categories" ("businessId", "categoryId")
SELECT "id", "categoryId" FROM "businesses"
ON CONFLICT DO NOTHING;

-- 8. Second subcategory for Sunnyside, CLIPNJOY, Burnaby, Snow and Dandy and Restezzzy.
INSERT INTO "business_categories" ("businessId", "categoryId")
SELECT b."id", c."id"
FROM "_business_leaf_map" m
JOIN "businesses" b ON b."id" = m."businessId"
JOIN "categories" c ON c."slug" = m."extraSlug"
WHERE m."extraSlug" IS NOT NULL
ON CONFLICT DO NOTHING;

-- 9. Invariants: abort instead of leaving a business on a parent or without its primary row.
DO $$
DECLARE
    on_parent       int;
    without_primary int;
BEGIN
    SELECT count(*) INTO on_parent
    FROM "businesses" b
    WHERE EXISTS (SELECT 1 FROM "categories" c WHERE c."parentId" = b."categoryId");

    IF on_parent > 0 THEN
        RAISE EXCEPTION 'Business migration: % businesses still on a category with children', on_parent;
    END IF;

    SELECT count(*) INTO without_primary
    FROM "businesses" b
    WHERE NOT EXISTS (
        SELECT 1 FROM "business_categories" bc
        WHERE bc."businessId" = b."id" AND bc."categoryId" = b."categoryId"
    );

    IF without_primary > 0 THEN
        RAISE EXCEPTION 'Business migration: % businesses without their primary category row', without_primary;
    END IF;
END $$;

DROP TABLE "_business_leaf_map";
DROP TABLE "_parent_default_leaf";
