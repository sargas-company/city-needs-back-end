import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import * as admin from 'firebase-admin';

import { FirebaseService } from '../../firebase/firebase.service';

/**
 * Turns a firebase-admin failure into the right HTTP status.
 *
 * The previous implementation was a single catch-all that reported every cause as
 * `401 'Invalid or expired Firebase ID token'`. That flattened "we could not reach Firebase" into
 * "your token is bad", so a transient Firebase Admin outage logged every user out at once. A token
 * problem is the client's to fix (401/403); an unreachable Firebase is ours (503) and is retryable.
 */
function toAuthException(error: unknown): never {
  const code = (error as { code?: string })?.code;

  switch (code) {
    case 'auth/id-token-expired':
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        errorCode: 'TOKEN_EXPIRED',
        message: 'Invalid or expired Firebase ID token',
      });
    case 'auth/id-token-revoked':
    case 'auth/session-cookie-revoked':
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        errorCode: 'TOKEN_REVOKED',
        message: 'Invalid or expired Firebase ID token',
      });
    case 'auth/argument-error':
    case 'auth/invalid-id-token':
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        errorCode: 'TOKEN_INVALID',
        message: 'Invalid or expired Firebase ID token',
      });
    case 'auth/user-disabled':
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'USER_DISABLED',
        message: 'This account has been disabled',
      });
    default:
      // Transport failure, key-fetch failure, timeout, ECONNRESET — anything that is not a verdict
      // about the token itself. Never a 401: the client must not read our outage as their logout.
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'Service Unavailable',
        errorCode: 'AUTH_BACKEND_UNAVAILABLE',
        message: 'Authentication service is temporarily unavailable',
      });
  }
}

export async function verifyToken(
  authHeader: string,
  request: Request & { firebaseUser?: admin.auth.DecodedIdToken },
  firebaseService: FirebaseService,
  checkRevoked = false,
) {
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    throw new UnauthorizedException({
      statusCode: 401,
      error: 'Unauthorized',
      errorCode: 'TOKEN_INVALID',
      message: 'Invalid authorization header format',
    });
  }

  let firebaseUser: admin.auth.DecodedIdToken;
  try {
    firebaseUser = await firebaseService.getAuth().verifyIdToken(token, checkRevoked);
  } catch (error) {
    toAuthException(error);
  }

  request.firebaseUser = firebaseUser;

  const uid = firebaseUser.uid;
  if (!uid) {
    throw new UnauthorizedException({
      statusCode: 401,
      error: 'Unauthorized',
      errorCode: 'TOKEN_INVALID',
      message: 'Invalid Firebase token payload',
    });
  }
  return uid;
}
