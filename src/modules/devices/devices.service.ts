import { Injectable } from '@nestjs/common';
import { DevicePlatform } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async registerDevice(
    userId: string,
    token: string,
    platform: DevicePlatform,
    deviceId?: string,
  ): Promise<void> {
    // Store tokens as-is: APNS tokens for iOS, FCM tokens for Android
    await this.prisma.$transaction(async (tx) => {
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
        update: { userId, platform, deviceId },
        create: { userId, token, platform, deviceId },
      });
    });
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
