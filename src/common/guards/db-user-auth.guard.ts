import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import * as admin from 'firebase-admin';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { STRICT_AUTH_KEY } from '../decorators/strict-auth.decorator';
import { AuthedRequestGate } from '../types/request-content.type';
import { findUser } from '../utils/find-user.utils';
import { verifyToken } from '../utils/verify-token.util';

@Injectable()
export class DbUserAuthGuard implements CanActivate {
  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<
      Request & {
        firebaseUser?: admin.auth.DecodedIdToken;
        user?: any;
        gate?: AuthedRequestGate;
      }
    >();

    const authHeader = request.headers.authorization;

    if (!authHeader) {
      throw new UnauthorizedException('Authorization header is missing');
    }

    const strictAuth = this.reflector.getAllAndOverride<boolean>(STRICT_AUTH_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const uid = await verifyToken(authHeader, request, this.firebaseService, strictAuth === true);

    await findUser(uid, request, this.prisma);
    return true;
  }
}
