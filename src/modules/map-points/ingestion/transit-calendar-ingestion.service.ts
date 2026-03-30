import { Injectable, Logger } from '@nestjs/common';

import { ArcGisCalendarClient } from './arcgis-calendar.client';
import { ArcGisFeature } from './arcgis.client';
import { PrismaService } from '../../../prisma/prisma.service';

interface NormalizedCalendar {
  serviceId: string;
  startDate: number;
  endDate: number;
  monday: boolean;
  tuesday: boolean;
  wednesday: boolean;
  thursday: boolean;
  friday: boolean;
  saturday: boolean;
  sunday: boolean;
}

const INSERT_BATCH_SIZE = 500;
const WEEKDAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

@Injectable()
export class TransitCalendarIngestionService {
  private readonly logger = new Logger(TransitCalendarIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisCalendarClient: ArcGisCalendarClient,
  ) {}

  async syncCalendar(): Promise<void> {
    this.logger.log('Starting transit calendar sync...');

    let features: ArcGisFeature[];

    try {
      features = await this.arcGisCalendarClient.fetchAllCalendar();
    } catch (error) {
      this.logger.error(
        `Failed to fetch calendar from ArcGIS: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const records = this.normalizeFeatures(features);
    this.logger.log(
      `Normalized ${records.length} calendar records from ${features.length} features`,
    );

    if (records.length === 0) {
      this.logger.warn('No valid calendar records received — skipping sync');
      return;
    }

    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.transitCalendar.deleteMany();

          for (let i = 0; i < records.length; i += INSERT_BATCH_SIZE) {
            const batch = records.slice(i, i + INSERT_BATCH_SIZE);

            await tx.transitCalendar.createMany({
              data: batch,
              skipDuplicates: true,
            });
          }
        },
        { timeout: 30_000 },
      );

      this.logger.log(`Sync complete: ${records.length} calendar records inserted`);
    } catch (error) {
      this.logger.error(
        `Failed to insert calendar records: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private normalizeFeatures(features: ArcGisFeature[]): NormalizedCalendar[] {
    return features
      .map((f) => {
        const a = f.attributes;
        const serviceId = String(a.service_id ?? a.SERVICE_ID ?? '');
        const startDate = Number(a.start_date ?? a.START_DATE);
        const endDate = Number(a.end_date ?? a.END_DATE);

        if (!serviceId || !isFinite(startDate) || !isFinite(endDate)) {
          return null;
        }

        const days: Record<string, boolean> = {};
        for (const key of WEEKDAY_KEYS) {
          const val = a[key] ?? a[key.toUpperCase()];
          days[key] = val === 1 || val === '1' || val === true;
        }

        return {
          serviceId,
          startDate,
          endDate,
          monday: days.monday,
          tuesday: days.tuesday,
          wednesday: days.wednesday,
          thursday: days.thursday,
          friday: days.friday,
          saturday: days.saturday,
          sunday: days.sunday,
        };
      })
      .filter((r): r is NormalizedCalendar => r !== null);
  }
}
