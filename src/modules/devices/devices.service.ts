import { Injectable } from '@nestjs/common';
import { DevicePlatform } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns whether pushes are enabled for the registered row, so the app can show the switch
   * as the server has it instead of assuming "registered means enabled".
   */
  async registerDevice(
    userId: string,
    token: string,
    platform: DevicePlatform,
    deviceId?: string,
  ): Promise<{ pushEnabled: boolean }> {
    // Store tokens as-is: APNS tokens for iOS, FCM tokens for Android
    return this.prisma.$transaction(async (tx) => {
      // The app registers on every launch and on every token rotation, so the switch has to be
      // carried over from the rows this call replaces — this user's row for the same token or the
      // same device. A row handed over from another account starts enabled: that choice was not
      // this user's. Off wins if the rows disagree, so a disabled device never starts pushing again.
      const previousRows = await tx.device.findMany({
        where: {
          userId,
          OR: deviceId ? [{ token }, { deviceId }] : [{ token }],
        },
        select: { pushEnabled: true },
      });
      const pushEnabled = previousRows.every((row) => row.pushEnabled);

      // APNS/FCM rotate tokens, which would otherwise leave the previous row of this
      // physical device behind forever. deviceId is stable across rotations, so it lets
      // us drop the stale row instead of waiting for a push to fail as invalid.
      if (deviceId) {
        await tx.device.deleteMany({
          where: { deviceId, NOT: { token } },
        });
      }

      await tx.device.upsert({
        where: { token },
        update: { userId, platform, deviceId, pushEnabled },
        create: { userId, token, platform, deviceId, pushEnabled },
      });

      return { pushEnabled };
    });
  }

  async setPushEnabled(userId: string, deviceId: string, enabled: boolean): Promise<boolean> {
    const result = await this.prisma.device.updateMany({
      where: { userId, deviceId },
      data: { pushEnabled: enabled },
    });

    return result.count > 0;
  }

  async removeDevice(userId: string, token: string): Promise<boolean> {
    const result = await this.prisma.device.deleteMany({
      where: { userId, token },
    });

    return result.count > 0;
  }

  async removeDeviceByDeviceId(userId: string, deviceId: string): Promise<boolean> {
    const result = await this.prisma.device.deleteMany({
      where: { userId, deviceId },
    });

    return result.count > 0;
  }

  async removeAllUserDevices(userId: string): Promise<number> {
    const result = await this.prisma.device.deleteMany({
      where: { userId },
    });

    return result.count;
  }
}
