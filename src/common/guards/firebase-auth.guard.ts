// src/common/guards/firebase-auth.guard.ts
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import * as admin from 'firebase-admin';
import { FirebaseService } from 'src/firebase/firebase.service';

import { verifyToken } from '../utils/verify-token.util';

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(private readonly firebaseService: FirebaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { firebaseUser?: admin.auth.DecodedIdToken }>();

    const authHeader = request.headers.authorization;

    if (!authHeader) {
      throw new UnauthorizedException('Authorization header is missing');
    }

    // Shared with DbUserAuthGuard so both classify failures identically: a bad token is 401/403,
    // an unreachable Firebase is 503. See verify-token.util.ts.
    await verifyToken(authHeader, request, this.firebaseService);

    return true;
  }
}
