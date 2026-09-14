// src/common/decorators/effective-role.decorator.ts
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { AuthedRequestGate } from '../types/request-content.type';

/**
 * The role the current request acts as, which is what services must branch on instead of
 * `user.role`: a business owner in user mode has to get the customer view of a need or a chat,
 * not the marketplace one.
 *
 * Falls back to the account role so routes behind guards that don't resolve a mode still work.
 */
export const EffectiveRole = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UserRole | null => {
    const request = ctx.switchToHttp().getRequest<{
      gate?: AuthedRequestGate;
      user?: { role?: UserRole | null };
    }>();

    return request.gate?.effectiveRole ?? request.user?.role ?? null;
  },
);
