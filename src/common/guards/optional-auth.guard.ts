import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Request } from 'express';
import * as admin from 'firebase-admin';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { AuthedRequestGate } from '../types/request-content.type';
import { findUser } from '../utils/find-user.utils';
import { verifyToken } from '../utils/verify-token.util';

@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      Request & {
        firebaseUser?: admin.auth.DecodedIdToken;
        user?: any;
        gate?: AuthedRequestGate;
      }
    >();

    const authHeader = request.headers.authorization;

    if (!authHeader) {
      return true;
    }

    const uid = await verifyToken(authHeader, request, this.firebaseService);

    try {
      await findUser(uid, request, this.prisma);
    } catch (e) {
      // A user that has no database row yet (an orphan being recovered) must not be blocked on
      // routes where auth is optional — serve them the anonymous response instead.
      if (!(e instanceof NotFoundException)) throw e;
    }

    return true;
  }
}
