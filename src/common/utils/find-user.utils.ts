import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { Request } from 'express';

import { ACCOUNT_MODE_HEADER, parseAccountMode, resolveEffectiveRole } from './account-mode.util';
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
          verificationWaivedAt: true,
          category: { select: { requiresVerification: true } },
        },
      },
    },
  });

  if (!dbUser) {
    // 404, NOT 401: the Firebase token is valid, the database row simply doesn't exist yet.
    // Returning 401 here made the mobile client treat it as an expired session — it refreshed
    // the token, retried, got 401 again and force-logged the user out into guest mode, so the
    // "sync on 404" recovery never ran and orphans could never sign in
    // (docs/auth-signup-orphan-fix.md §2.4).
    throw new NotFoundException({
      statusCode: 404,
      error: 'Not Found',
      errorCode: 'USER_NOT_SYNCED',
      message: 'User is not synced',
    });
  }

  if (dbUser.status === UserStatus.SUSPENDED) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      errorCode: 'USER_SUSPENDED',
      message: 'User is suspended',
    });
  }

  if (dbUser.status === UserStatus.DELETED) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      errorCode: 'USER_DELETED',
      message: 'User is deleted',
    });
  }

  request.user = dbUser;

  // The effective role is resolved once, here, for every authenticated request — both guards that
  // load a user go through this function. Authorization (RolesGuard) and the services that branch
  // on "customer or business" read it instead of `dbUser.role`.
  const accountMode = parseAccountMode(request.headers?.[ACCOUNT_MODE_HEADER]);

  request.gate = {
    role: dbUser.role,
    accountMode,
    effectiveRole: resolveEffectiveRole(dbUser.role, accountMode),
    onboardingStep: dbUser.onboardingStep,
    business: {
      businessId: dbUser.business?.id ?? null,
      businessStatus: dbUser.business?.status ?? null,
      verificationGraceDeadlineAt: dbUser.business?.verificationGraceDeadlineAt ?? null,
      requiresVerification: dbUser.business?.category?.requiresVerification ?? null,
      verificationWaived: (dbUser.business?.verificationWaivedAt ?? null) !== null,
    },
  };
}
