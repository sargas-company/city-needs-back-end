import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { Request } from 'express';

import { PrismaService } from '../../prisma/prisma.service';
import { AuthedRequestGate } from '../types/request-content.type';

export async function findUser(
  uid: string,
  request: Request & {
    user?: any;
    gate?: AuthedRequestGate;
  },
  prisma: PrismaService,
) {
  const dbUser = await prisma.user.findUnique({
    where: { authExternalId: uid },
    include: {
      business: {
        select: {
          id: true,
          status: true,
          verificationGraceDeadlineAt: true,
          category: { select: { requiresVerification: true } },
        },
      },
    },
  });

  if (!dbUser) {
    throw new UnauthorizedException('User is not synced');
  }

  if (dbUser.status === UserStatus.SUSPENDED) {
    throw new ForbiddenException('User is suspended');
  }

  if (dbUser.status === UserStatus.DELETED) {
    throw new ForbiddenException('User is deleted');
  }

  request.user = dbUser;

  request.gate = {
    role: dbUser.role,
    onboardingStep: dbUser.onboardingStep,
    business: {
      businessId: dbUser.business?.id ?? null,
      businessStatus: dbUser.business?.status ?? null,
      verificationGraceDeadlineAt: dbUser.business?.verificationGraceDeadlineAt ?? null,
      requiresVerification: dbUser.business?.category?.requiresVerification ?? null,
    },
  };
}
