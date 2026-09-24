-- Fills the two-level category tree: 15 top-level categories, 48 subcategories.
-- Spec: docs/business-subcategories/06-category-mapping.md, sections 1-2.
--
-- Written as INSERT ... ON CONFLICT (slug) so the same migration yields the same tree on
-- production (15 flat categories), on a seeded local database (9) and on an empty one
-- (`migrate reset`, the seed is not wired into Prisma). A bare UPDATE would miss the rows
-- a given database does not have and leave subcategories without a parent.
--
-- Slugs never change: renamed and lowered rows keep theirs, so `categorySlug` links and
-- REALTORS_CATEGORY_SLUG keep working. Lowered rows (realtors, mortgage-brokers,
-- photographers, cleaning) keep their id, so businesses, needs and user interests move
-- with them without touching those tables.
--
-- Businesses still sitting on a category that became a parent are moved to a leaf by the
-- next migration.

-- 1. Top-level categories that get children.
-- Renamed / existing rows: only the title changes. Description and the verification flags
-- stay as they are on the database (production is the source of truth). placeholderLabel
-- moves to the leaves, otherwise the Home rotation would show "a Contractor" next to
-- "a Plumber".
INSERT INTO "categories" ("id", "title", "slug", "description", "requiresVerification", "gracePeriodHours", "placeholderLabel", "parentId")
VALUES
    (gen_random_uuid()::text, 'Home Services',             'home-contractors',        'Home improvement, construction, and contractor services', true,  NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Food & Restaurants',        'hotel-restaurant',        'Restaurants, cafes, and food services',                   false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Financial Services',        'tax-accounting',          'Accounting, tax, insurance, and financial advice',        false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Marketing & Creative',      'marketing-media',         'Marketing, web, photo, and video production',             false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Transportation & Delivery', 'transportation-delivery', 'Courier, freight, and local delivery services',           false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Beauty & Personal Care',    'beauty-personal-care',    'Beauty, grooming, and personal care services',            false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Real Estate',               'real-estate',             'Real estate agents and property services',                false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Health & Wellness',         'health-wellness',         'Health, therapy, and wellness services',                  false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Shopping & Retail',         'shopping-retail',         'Local shops and retail businesses',                       false, NULL, NULL, NULL),
    (gen_random_uuid()::text, 'Technology Services',       'technology-services',     'IT, software, and home technology services',              false, NULL, NULL, NULL)
ON CONFLICT ("slug") DO UPDATE
SET "title"            = EXCLUDED."title",
    "parentId"         = NULL,
    "placeholderLabel" = NULL;

-- 2. Top-level categories without children. Production stays the source of truth, so an
-- existing row is left alone; the insert only covers databases that miss it (`other` is
-- not in seed.ts).
INSERT INTO "categories" ("id", "title", "slug", "description", "requiresVerification", "gracePeriodHours", "placeholderLabel", "parentId")
VALUES
    (gen_random_uuid()::text, 'Catering Services', 'catering-services', 'Catering and food services for events and gatherings',       true,  NULL, 'Catering',         NULL),
    (gen_random_uuid()::text, 'Tiffin Services',   'tiffin-services',   'Home-cooked meal delivery and tiffin subscription services', false, NULL, 'a Tiffin Service', NULL),
    (gen_random_uuid()::text, 'Event Planners',    'event-planners',    'Event planning, coordination, and management services',      false, NULL, 'an Event Planner', NULL),
    (gen_random_uuid()::text, 'Community',         'community',         'Community services, local organizations, and social groups', false, NULL, NULL,               NULL),
    (gen_random_uuid()::text, 'Other',             'other',             NULL,                                                         false, NULL, NULL,               NULL)
ON CONFLICT ("slug") DO NOTHING;

-- 3. Subcategories.
-- requiresVerification and gracePeriodHours are copied from the parent: a business always
-- sits on a leaf, so the flag is read from the leaf and nothing in the code inherits it.
-- Every Home Services leaf therefore gets true, the cleaning ones included.
-- own_verification is set only on the four lowered rows: a flag the row already had is
-- never loosened (Realtor stays true under a Real Estate parent that is false).
-- Placeholder wording is a draft pending client approval.
INSERT INTO "categories" ("id", "title", "slug", "description", "requiresVerification", "gracePeriodHours", "placeholderLabel", "parentId")
SELECT gen_random_uuid()::text,
       v.title,
       v.slug,
       v.description,
       COALESCE(v.own_verification, false) OR p."requiresVerification",
       p."gracePeriodHours",
       v.placeholder_label,
       p."id"
FROM (VALUES
    -- Home Services (26)
    ('home-contractors', 'Plumbing',                     'plumbing',                  NULL, NULL::boolean, 'a Plumber'),
    ('home-contractors', 'Electrician',                  'electrician',               NULL, NULL,          'an Electrician'),
    ('home-contractors', 'HVAC, Heating & Cooling',      'hvac-heating-cooling',      NULL, NULL,          'HVAC Service'),
    ('home-contractors', 'Handyman',                     'handyman',                  NULL, NULL,          'a Handyman'),
    ('home-contractors', 'General Contractor',           'general-contractor',        NULL, NULL,          'a General Contractor'),
    ('home-contractors', 'Home Renovations',             'home-renovations',          NULL, NULL,          'Home Renovations'),
    ('home-contractors', 'Roofing',                      'roofing',                   NULL, NULL,          'a Roofer'),
    ('home-contractors', 'Flooring & Tile Installation', 'flooring-tile-installation', NULL, NULL,         'Flooring Installation'),
    ('home-contractors', 'Snow Removal',                 'snow-removal',              NULL, NULL,          'Snow Removal'),
    ('home-contractors', 'Landscaping',                  'landscaping',               NULL, NULL,          'Landscaping'),
    ('home-contractors', 'Lawn Care',                    'lawn-care',                 NULL, NULL,          'Lawn Care'),
    ('home-contractors', 'Property Maintenance',         'property-maintenance',      NULL, NULL,          'Property Maintenance'),
    -- Lowered row: the former top-level Cleaning, resolves the Cleaning / House Cleaning duplicate.
    ('home-contractors', 'House Cleaning',               'cleaning',                  'Residential cleaning services', false, 'House Cleaning'),
    ('home-contractors', 'Commercial Cleaning',          'commercial-cleaning',       NULL, NULL,          'Commercial Cleaning'),
    ('home-contractors', 'Pest Control',                 'pest-control',              NULL, NULL,          'Pest Control'),
    ('home-contractors', 'Painting',                     'painting',                  NULL, NULL,          'a Painter'),
    ('home-contractors', 'Carpentry',                    'carpentry',                 NULL, NULL,          'a Carpenter'),
    ('home-contractors', 'Appliance Repair',             'appliance-repair',          NULL, NULL,          'Appliance Repair'),
    ('home-contractors', 'Locksmith',                    'locksmith',                 NULL, NULL,          'a Locksmith'),
    ('home-contractors', 'Garage Door Services',         'garage-door-services',      NULL, NULL,          'Garage Door Repair'),
    ('home-contractors', 'Moving Services',              'moving-services',           NULL, NULL,          'Movers'),
    ('home-contractors', 'Junk Removal',                 'junk-removal',              NULL, NULL,          'Junk Removal'),
    ('home-contractors', 'Window & Door Installation',   'window-door-installation',  NULL, NULL,          'Window Installation'),
    ('home-contractors', 'Concrete & Masonry',           'concrete-masonry',          NULL, NULL,          'Concrete Work'),
    ('home-contractors', 'Fencing & Decks',              'fencing-decks',             NULL, NULL,          'a Fence Builder'),
    ('home-contractors', 'Basement Development',         'basement-development',      NULL, NULL,          'Basement Development'),
    -- Transportation & Delivery (4)
    ('transportation-delivery', 'Courier Services',  'courier-services',  NULL, NULL, 'a Courier'),
    ('transportation-delivery', 'Freight Transport', 'freight-transport', NULL, NULL, 'Freight Transport'),
    ('transportation-delivery', 'Local Delivery',    'local-delivery',    NULL, NULL, 'Local Delivery'),
    ('transportation-delivery', 'Liquor Delivery',   'liquor-delivery',   NULL, NULL, 'Liquor Delivery'),
    -- Financial Services (4)
    ('tax-accounting', 'Financial Advisor',             'financial-advisor',           NULL, NULL, 'a Financial Advisor'),
    -- Lowered row.
    ('tax-accounting', 'Mortgage Broker',               'mortgage-brokers',            'Mortgage lending and home financing services', true, 'a Mortgage Broker'),
    ('tax-accounting', 'Insurance & Employee Benefits', 'insurance-employee-benefits', NULL, NULL, 'Insurance'),
    ('tax-accounting', 'Tax Preparation & Accounting',  'tax-preparation-accounting',  NULL, NULL, 'an Accountant'),
    -- Marketing & Creative (5)
    ('marketing-media', 'Digital Marketing', 'digital-marketing', NULL, NULL, 'Digital Marketing'),
    ('marketing-media', 'Web Development',   'web-development',   NULL, NULL, 'a Web Developer'),
    -- Lowered row.
    ('marketing-media', 'Photography',       'photographers',     'Photography services for all occasions', false, 'a Photographer'),
    ('marketing-media', 'Videography',       'videography',       NULL, NULL, 'a Videographer'),
    ('marketing-media', 'Media Production',  'media-production',  NULL, NULL, 'Media Production'),
    -- Technology Services (2)
    ('technology-services', 'Software & IT Services',  'software-it-services',  NULL, NULL, 'IT Support'),
    ('technology-services', 'TV & Streaming Services', 'tv-streaming-services', NULL, NULL, 'TV & Streaming Setup'),
    -- Real Estate (1). Lowered row: the slug `realtors` is REALTORS_CATEGORY_SLUG.
    ('real-estate', 'Realtor', 'realtors', 'Real estate agents and property services', true, 'a Realtor'),
    -- Health & Wellness (1)
    ('health-wellness', 'Massage Therapy', 'massage-therapy', NULL, NULL, 'a Massage Therapist'),
    -- Shopping & Retail (3)
    ('shopping-retail', 'Jewelry & Accessories',  'jewelry-accessories',  NULL, NULL, 'Jewelry'),
    ('shopping-retail', 'Mattresses & Furniture', 'mattresses-furniture', NULL, NULL, 'a New Mattress'),
    ('shopping-retail', 'Bedroom Furniture',      'bedroom-furniture',    NULL, NULL, 'Bedroom Furniture'),
    -- Food & Restaurants (1)
    ('hotel-restaurant', 'Pizza Restaurant', 'pizza-restaurant', NULL, NULL, 'Pizza'),
    -- Beauty & Personal Care (1)
    ('beauty-personal-care', 'Makeup Artist', 'makeup-artist', NULL, NULL, 'a Makeup Artist')
) AS v(parent_slug, title, slug, description, own_verification, placeholder_label)
JOIN "categories" p ON p."slug" = v.parent_slug
ON CONFLICT ("slug") DO UPDATE
SET "title"                = EXCLUDED."title",
    "parentId"             = EXCLUDED."parentId",
    "description"          = COALESCE(EXCLUDED."description", "categories"."description"),
    "requiresVerification" = "categories"."requiresVerification" OR EXCLUDED."requiresVerification",
    "gracePeriodHours"     = COALESCE("categories"."gracePeriodHours", EXCLUDED."gracePeriodHours"),
    "placeholderLabel"     = EXCLUDED."placeholderLabel";

-- 4. Sanity checks: abort the migration instead of leaving a broken tree behind.
DO $$
DECLARE
    subcategories int;
    third_level   int;
BEGIN
    SELECT count(*) INTO third_level
    FROM "categories" c
    JOIN "categories" p ON p."id" = c."parentId"
    WHERE p."parentId" IS NOT NULL;

    IF third_level > 0 THEN
        RAISE EXCEPTION 'Category tree: % categories on a third level', third_level;
    END IF;

    SELECT count(*) INTO subcategories
    FROM "categories" c
    JOIN "categories" p ON p."id" = c."parentId"
    WHERE p."slug" IN (
        'home-contractors', 'transportation-delivery', 'tax-accounting', 'marketing-media',
        'technology-services', 'real-estate', 'health-wellness', 'shopping-retail',
        'hotel-restaurant', 'beauty-personal-care'
    );

    IF subcategories <> 48 THEN
        RAISE EXCEPTION 'Category tree: expected 48 subcategories, got %', subcategories;
    END IF;
END $$;
