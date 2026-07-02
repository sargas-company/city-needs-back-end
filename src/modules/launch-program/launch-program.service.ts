import { BadRequestException, Injectable } from '@nestjs/common';
import { LaunchProgramSetting } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { BillingService, BusinessPlan } from '../billing/billing.service';
import { UpdateLaunchProgramSettingsDto } from './dto/update-launch-program-settings.dto';
import { buildDisplayState, LaunchProgramDisplay } from '../../common/utils/launch-program.util';

@Injectable()
export class LaunchProgramService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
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

      return true;
    }

    return false;
  }
}
