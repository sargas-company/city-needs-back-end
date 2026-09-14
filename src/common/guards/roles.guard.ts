import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuthedRequestGate } from '../types/request-content.type';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<{ user?: { role?: UserRole | null }; gate?: AuthedRequestGate }>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    // Match against the *effective* role, so a business owner running in user mode is turned away
    // from business-only routes exactly like an ordinary customer would be. The fallback keeps
    // routes whose guard never resolved a mode behaving as before.
    const role = request.gate?.effectiveRole ?? user.role ?? null;

    const hasRole = role !== null && requiredRoles.includes(role);

    if (!hasRole) {
      throw new ForbiddenException(`Only ${requiredRoles.join(', ')} can access this resource`);
    }

    return true;
  }
}
