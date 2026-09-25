import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BusinessStatus, UserRole } from '@prisma/client';

import { BusinessVerificationGuard } from '../../src/common/guards/business-verification.guard';
import { AuthedRequestGate } from '../../src/common/types/request-content.type';

describe('BusinessVerificationGuard', () => {
  const blockingBusiness = {
    businessId: 'biz-1',
    businessStatus: BusinessStatus.PENDING,
    // Grace ran out yesterday, so an owner acting as an owner must be blocked.
    verificationGraceDeadlineAt: new Date(Date.now() - 86_400_000),
    requiresVerification: true,
    verificationWaived: false,
  };

  const build = (gate: Partial<AuthedRequestGate> | undefined, skip = false) => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(skip),
    } as unknown as Reflector;

    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ gate }) }),
    } as unknown as ExecutionContext;

    return () => new BusinessVerificationGuard(reflector).canActivate(context);
  };

  it('should block an unverified business owner in business mode', () => {
    expect(
      build({
        role: UserRole.BUSINESS_OWNER,
        accountMode: 'business',
        effectiveRole: UserRole.BUSINESS_OWNER,
        business: blockingBusiness,
      }),
    ).toThrow(ForbiddenException);
  });

  // This guard is global: reading the account role here would answer 403 VERIFICATION_REQUIRED to
  // every request an owner makes in user mode — posting a need, booking, chatting — even though
  // none of them touch the business side.
  it('should let the same owner through in user mode', () => {
    expect(
      build({
        role: UserRole.BUSINESS_OWNER,
        accountMode: 'user',
        effectiveRole: UserRole.END_USER,
        business: blockingBusiness,
      })(),
    ).toBe(true);
  });

  it('should keep blocking when no mode was sent at all', () => {
    expect(
      build({
        role: UserRole.BUSINESS_OWNER,
        accountMode: null,
        effectiveRole: UserRole.BUSINESS_OWNER,
        business: blockingBusiness,
      }),
    ).toThrow(ForbiddenException);
  });

  // An admin's move into the category counted in place of verification.
  it('should let a business whose verification an admin waived through', () => {
    expect(
      build({
        role: UserRole.BUSINESS_OWNER,
        accountMode: 'business',
        effectiveRole: UserRole.BUSINESS_OWNER,
        business: { ...blockingBusiness, verificationWaived: true },
      })(),
    ).toBe(true);
  });

  it('should ignore requests without a gate and routes that opt out', () => {
    expect(build(undefined)()).toBe(true);
    expect(
      build(
        {
          role: UserRole.BUSINESS_OWNER,
          accountMode: 'business',
          effectiveRole: UserRole.BUSINESS_OWNER,
          business: blockingBusiness,
        },
        true,
      )(),
    ).toBe(true);
  });
});
