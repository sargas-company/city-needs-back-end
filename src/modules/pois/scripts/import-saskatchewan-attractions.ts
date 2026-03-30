/**
 * Saskatchewan Attractions Import Script
 *
 * This script imports attractions for Saskatoon and Regina from Geoapify.
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts
 *
 * Options:
 *   --dry-run       Preview what would be imported without making changes
 *   --city=NAME     Import only specific city (Saskatoon or Regina)
 *
 * Examples:
 *   # Full import
 *   npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts
 *
 *   # Dry run
 *   npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts --dry-run
 *
 *   # Single city
 *   npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts --city=Saskatoon
 */

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from '../../../app.module';
import { PoiImportService } from '../poi-import.service';

async function bootstrap() {
  const logger = new Logger('POI Import Script');

  // Parse command line arguments
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const cityArg = args.find((arg) => arg.startsWith('--city='));
  const cities = cityArg ? [cityArg.split('=')[1]] : undefined;

  logger.log('========================================');
  logger.log('Saskatchewan Attractions Import');
  logger.log('========================================');
  logger.log(`Dry run: ${dryRun}`);
  if (cities) {
    logger.log(`Cities: ${cities.join(', ')}`);
  } else {
    logger.log('Cities: All (Saskatoon, Regina)');
  }
  logger.log('========================================\n');

  try {
    // Create NestJS application context
    const app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error', 'warn', 'log'],
    });

    const importService = app.get(PoiImportService);

    // Run the import
    const summary = await importService.runImport({
      dryRun,
      cities,
    });

    // Exit with appropriate code
    if (summary.totalErrors > 0) {
      logger.warn(`Import completed with ${summary.totalErrors} errors`);
      process.exit(1);
    } else {
      logger.log('Import completed successfully!');
      process.exit(0);
    }
  } catch (error) {
    logger.error(`Import failed: ${String(error)}`);
    if (error instanceof Error) {
      logger.error(error.stack);
    }
    process.exit(1);
  }
}

bootstrap();
