import { Injectable } from '@nestjs/common';
import { DevicePlatform } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async registerDevice(userId: string, token: string, platform: DevicePlatform): Promise<void> {
    await this.prisma.device.upsert({
      where: { token },
      update: { userId },
      create: { userId, token, platform },
    });
  }

  async removeDevice(userId: string, token: string): Promise<boolean> {
    const result = await this.prisma.device.deleteMany({
      where: { userId, token },
    });

    return result.count > 0;
  }
}
