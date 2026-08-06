import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { Request } from 'express';

import { findUser } from '../../src/common/utils/find-user.utils';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('findUser', () => {
  const uid = 'firebase-uid-1';

  let prisma: { user: { findUnique: jest.Mock } };
  let request: Request & { user?: any; gate?: any };

  beforeEach(() => {
    prisma = { user: { findUnique: jest.fn() } };
    request = {} as Request;
  });

  const call = () => findUser(uid, request, prisma as unknown as PrismaService);

  // An "orphan" (Firebase account with no database row) must be told the row is missing, not
  // that it is unauthenticated — the client reacts to 401 by logging the user out, which used
  // to make orphans unable to sign in at all. See docs/auth-signup-orphan-fix.md §2.4.
  it('should throw NotFound (not Unauthorized) when the user has no database row', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(call()).rejects.toThrow(NotFoundException);
    await expect(call()).rejects.toThrow('User is not synced');
  });

  it('should throw Forbidden for a suspended user', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', status: UserStatus.SUSPENDED });

    await expect(call()).rejects.toThrow(ForbiddenException);
  });

  it('should throw Forbidden for a deleted user', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', status: UserStatus.DELETED });

    await expect(call()).rejects.toThrow(ForbiddenException);
  });

  it('should attach the user and the gate for an active user', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      status: UserStatus.ACTIVE,
      role: 'END_USER',
      onboardingStep: 2,
      business: null,
    });

    await expect(call()).resolves.toBe(undefined);
    expect(request.user).toEqual(expect.objectContaining({ id: 'user-1' }));
    expect(request.gate).toEqual({
      role: 'END_USER',
      onboardingStep: 2,
      business: {
        businessId: null,
        businessStatus: null,
        verificationGraceDeadlineAt: null,
        requiresVerification: null,
      },
    });
  });
});
