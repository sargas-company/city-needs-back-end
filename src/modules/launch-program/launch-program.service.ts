import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { LaunchProgramSetting, Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { BillingService, BusinessPlan } from '../billing/billing.service';
import { UpdateLaunchProgramSettingsDto } from './dto/update-launch-program-settings.dto';
import { buildDisplayState, LaunchProgramDisplay } from '../../common/utils/launch-program.util';
import { BillingLimitsService } from '../billing/services/billing-limits.service';

@Injectable()
export class LaunchProgramService {
  private readonly logger = new Logger(LaunchProgramService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly billingLimitsService: BillingLimitsService,
  ) {}

  async getSettings(): Promise<LaunchProgramSetting> {
    const settings = await this.prisma.launchProgramSetting.findFirst();

    if (!settings) {
      return this.prisma.launchProgramSetting.create({
        data: {
          enabled: true,
          autoTrigger: true,
          opportunitiesTarget: 5,
          freePeriodMonths: 3,
          startedAt: null,
        },
      });
    }

    return settings;
  }

  async updateSettings(dto: UpdateLaunchProgramSettingsDto): Promise<LaunchProgramSetting> {
    const currentSettings = await this.getSettings();

    const updateData: any = { ...dto };

    // Only set startedAt if we are enabling (or already enabled) AND it has never been set
    if (dto.enabled === true && currentSettings.startedAt === null) {
      updateData.startedAt = new Date();
    }

    return this.prisma.launchProgramSetting.update({
      where: { id: currentSettings.id },
      data: updateData,
    });
  }

  async getLaunchProgramForMe(businessId: string): Promise<LaunchProgramDisplay | null> {
    const currentSettings = await this.getSettings();
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });

    if (!business) {
      throw new BadRequestException('Business not found');
    }
    const currentDate = new Date();

    const businessPlan = await this.billingService.getBusinessPlan(businessId);

    if (!currentSettings.enabled || businessPlan === BusinessPlan.PAID) {
      return null;
    }

    return buildDisplayState(business, currentSettings, currentDate);
  }

  /**
   * Called at the point onboarding is actually complete for a BUSINESS_OWNER.
   * The `launchProgramStatus: 'FREE'` guard in `where` makes this idempotent and
   * race-safe: calling it again, or on a business that's already ACTIVE/LOCKED,
   * is a no-op — the trial clock never gets reset.
   */
  async activateBusinessIfNeeded(
    executor: Prisma.TransactionClient | PrismaService,
    businessId: string,
  ): Promise<void> {
    await executor.business.updateMany({
      where: { id: businessId, launchProgramStatus: 'FREE' },
      data: { launchProgramStatus: 'ACTIVE', activatedAt: new Date() },
    });
  }

  async lockBusiness(businessId: string): Promise<boolean> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });

    if (!business) {
      throw new BadRequestException('Business not found');
    }

    if (business.launchProgramStatus === 'ACTIVE') {
      const currentDate = new Date();

      await this.prisma.business.update({
        where: { id: businessId },
        data: {
          launchProgramStatus: 'LOCKED',
          launchLockedAt: currentDate,
        },
      });

      try {
        await this.billingLimitsService.enforcePlanLimits(businessId);
      } catch (e) {
        this.logger.error(`Failed to enforce limits after lock for ${businessId}`, e);
      }

      return true;
    }

    return false;
  }
}
