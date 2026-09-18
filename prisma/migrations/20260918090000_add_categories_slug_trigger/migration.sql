-- Auto-fill categories.slug from categories.title when the slug is left empty.
-- Exists for rows created by hand in a SQL client: the API always sends a slug,
-- so this trigger is a no-op on the application path.
CREATE OR REPLACE FUNCTION categories_set_slug() RETURNS trigger AS $$
DECLARE
    base      text;
    candidate text;
    n         int := 1;
BEGIN
    -- An explicit slug always wins; a collision then surfaces as a unique violation
    -- instead of being silently renamed.
    IF NEW."slug" IS NOT NULL AND NEW."slug" <> '' THEN
        RETURN NEW;
    END IF;

    base := trim(both '-' from
        regexp_replace(lower(coalesce(NEW."title", '')), '[^a-z0-9]+', '-', 'g'));

    IF base = '' THEN
        base := 'category';
    END IF;

    candidate := base;

    WHILE EXISTS (
        SELECT 1 FROM "categories" c
        WHERE c."slug" = candidate
          AND c."id" IS DISTINCT FROM NEW."id"
    ) LOOP
        n := n + 1;
        candidate := base || '-' || n;
    END LOOP;

    NEW."slug" := candidate;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS categories_set_slug_biu ON "categories";

CREATE TRIGGER categories_set_slug_biu
    BEFORE INSERT OR UPDATE ON "categories"
    FOR EACH ROW EXECUTE FUNCTION categories_set_slug();
