import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';
import { Request } from 'express';

import { AuthedRequestGate } from '../../src/common/types/request-content.type';
import { findUser } from '../../src/common/utils/find-user.utils';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('findUser', () => {
  const uid = 'firebase-uid-1';

  let prisma: { user: { findUnique: jest.Mock } };
  let request: Request & { user?: any; gate?: AuthedRequestGate };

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
      accountMode: null,
      effectiveRole: 'END_USER',
      onboardingStep: 2,
      business: {
        businessId: null,
        businessStatus: null,
        verificationGraceDeadlineAt: null,
        requiresVerification: null,
        verificationWaived: false,
      },
    });
  });

  describe('effective role', () => {
    const authenticate = async (role: UserRole, headers: Record<string, string> = {}) => {
      request = { headers } as unknown as Request;
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        status: UserStatus.ACTIVE,
        role,
        onboardingStep: null,
        business: null,
      });

      await findUser(uid, request, prisma as unknown as PrismaService);
      return request.gate as AuthedRequestGate;
    };

    it('should downgrade a business owner to END_USER in user mode', async () => {
      const gate = await authenticate(UserRole.BUSINESS_OWNER, { 'x-account-mode': 'user' });

      expect(gate.role).toBe(UserRole.BUSINESS_OWNER);
      expect(gate.accountMode).toBe('user');
      expect(gate.effectiveRole).toBe(UserRole.END_USER);
    });

    // The header narrows access, it never widens it — otherwise anyone could send
    // `X-Account-Mode: business` and reach the marketplace.
    it('should not promote an END_USER that asks for business mode', async () => {
      const gate = await authenticate(UserRole.END_USER, { 'x-account-mode': 'business' });

      expect(gate.effectiveRole).toBe(UserRole.END_USER);
    });

    it('should not downgrade an ADMIN', async () => {
      const gate = await authenticate(UserRole.ADMIN, { 'x-account-mode': 'user' });

      expect(gate.effectiveRole).toBe(UserRole.ADMIN);
    });

    // Builds already in the stores send no header and must keep working exactly as before.
    it('should keep the account role when the header is missing', async () => {
      const gate = await authenticate(UserRole.BUSINESS_OWNER);

      expect(gate.accountMode).toBeNull();
      expect(gate.effectiveRole).toBe(UserRole.BUSINESS_OWNER);
    });

    it('should ignore an unrecognised header value', async () => {
      const gate = await authenticate(UserRole.BUSINESS_OWNER, { 'x-account-mode': 'admin' });

      expect(gate.accountMode).toBeNull();
      expect(gate.effectiveRole).toBe(UserRole.BUSINESS_OWNER);
    });
  });
});
