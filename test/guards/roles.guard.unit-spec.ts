import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

import { RolesGuard } from '../../src/common/guards/roles.guard';
import { AuthedRequestGate } from '../../src/common/types/request-content.type';

describe('RolesGuard', () => {
  const build = (
    requiredRoles: UserRole[] | undefined,
    request: { user?: unknown; gate?: Partial<AuthedRequestGate> },
  ) => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(requiredRoles),
    } as unknown as Reflector;

    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    return () => new RolesGuard(reflector).canActivate(context);
  };

  it('should allow a route with no @Roles metadata', () => {
    expect(build(undefined, {})()).toBe(true);
  });

  it('should throw when the request carries no user', () => {
    expect(build([UserRole.END_USER], {})).toThrow(ForbiddenException);
  });

  // A business owner in user mode must be turned away from business-only routes exactly like an
  // ordinary customer — that is the server-side half of "no business powers in User Mode".
  it('should reject a business-only route for a business owner in user mode', () => {
    const canActivate = build([UserRole.BUSINESS_OWNER], {
      user: { role: UserRole.BUSINESS_OWNER },
      gate: { role: UserRole.BUSINESS_OWNER, effectiveRole: UserRole.END_USER },
    });

    expect(canActivate).toThrow(ForbiddenException);
  });

  it('should allow a customer route for a business owner in user mode', () => {
    const canActivate = build([UserRole.END_USER], {
      user: { role: UserRole.BUSINESS_OWNER },
      gate: { role: UserRole.BUSINESS_OWNER, effectiveRole: UserRole.END_USER },
    });

    expect(canActivate()).toBe(true);
  });

  it('should keep a business owner in business mode on business routes', () => {
    const canActivate = build([UserRole.BUSINESS_OWNER], {
      user: { role: UserRole.BUSINESS_OWNER },
      gate: { role: UserRole.BUSINESS_OWNER, effectiveRole: UserRole.BUSINESS_OWNER },
    });

    expect(canActivate()).toBe(true);
  });

  // Guards that don't resolve a mode (or requests from a build that predates the header) must
  // fall back to the account role rather than losing authorization entirely.
  it('should fall back to the account role when no gate was resolved', () => {
    expect(build([UserRole.ADMIN], { user: { role: UserRole.ADMIN } })()).toBe(true);
    expect(build([UserRole.ADMIN], { user: { role: UserRole.END_USER } })).toThrow(
      ForbiddenException,
    );
  });
});
