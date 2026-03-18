import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Request } from 'express';
import { PrismaService } from 'src/prisma/prisma.service';

interface ReelOwnerRequest extends Request {
  user?: { id: string };
  params: { reelId?: string } & Request['params'];
}

@Injectable()
export class ReelOwnerGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ReelOwnerRequest>();
    const user = request.user;
    const reelId = request.params.reelId;

    if (!user || !reelId) {
      throw new ForbiddenException();
    }

    const reel = await this.prisma.reel.findUnique({
      where: { id: reelId },
      select: { business: { select: { ownerUserId: true } } },
    });

    if (!reel) {
      throw new NotFoundException('Reel not found');
    }

    if (reel.business.ownerUserId !== user.id) {
      throw new ForbiddenException('You do not own this reel');
    }

    return true;
  }
}
