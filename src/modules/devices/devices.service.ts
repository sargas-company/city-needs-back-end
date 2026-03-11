import { Injectable } from '@nestjs/common';
import { DevicePlatform } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async registerDevice(userId: string, token: string, platform: DevicePlatform): Promise<void> {
    // Store tokens as-is: APNS tokens for iOS, FCM tokens for Android
    await this.prisma.device.upsert({
      where: { token },
      update: { userId, platform },
      create: { userId, token, platform },
    });
  }

  async removeDevice(userId: string, token: string): Promise<boolean> {
    const result = await this.prisma.device.deleteMany({
      where: { userId, token },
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
