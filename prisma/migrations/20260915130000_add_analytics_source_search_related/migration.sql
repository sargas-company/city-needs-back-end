-- AlterEnum
-- Profile views opened from the "More options for your need" block of the search screen.
-- No data changes: existing events keep their source.
ALTER TYPE "AnalyticsSource" ADD VALUE 'SEARCH_RELATED' AFTER 'SEARCH';
