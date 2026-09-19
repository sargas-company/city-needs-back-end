-- AlterTable
-- Noun phrase shown after "need" in the rotating Home search placeholder, article included.
-- NULL keeps the category out of the rotation (e.g. "Community").
ALTER TABLE "categories" ADD COLUMN "placeholderLabel" TEXT;

-- Backfill the existing categories. Matched by slug, which is stable across environments;
-- rows missing on a given database are simply skipped. Wording is a draft pending client approval.
UPDATE "categories" AS c
SET "placeholderLabel" = v.label
FROM (VALUES
    ('home-contractors',  'a Contractor'),
    ('realtors',          'a Realtor'),
    ('mortgage-brokers',  'a Mortgage Broker'),
    ('cleaning',          'Cleaning'),
    ('catering-services', 'Catering'),
    ('tiffin-services',   'a Tiffin Service'),
    ('photographers',     'a Photographer'),
    ('event-planners',    'an Event Planner')
) AS v(slug, label)
WHERE c."slug" = v.slug;
