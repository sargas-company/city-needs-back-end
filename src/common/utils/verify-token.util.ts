import { UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import * as admin from 'firebase-admin';

import { FirebaseService } from '../../firebase/firebase.service';

export async function verifyToken(
  authHeader: string,
  request: Request & { firebaseUser?: admin.auth.DecodedIdToken },
  firebaseService: FirebaseService,
) {
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    throw new UnauthorizedException('Invalid authorization header format');
  }

  let firebaseUser: admin.auth.DecodedIdToken;
  try {
    firebaseUser = await firebaseService.getAuth().verifyIdToken(token, true);
  } catch {
    throw new UnauthorizedException('Invalid or expired Firebase ID token');
  }

  request.firebaseUser = firebaseUser;

  const uid = firebaseUser.uid;
  if (!uid) {
    throw new UnauthorizedException('Invalid Firebase token payload');
  }
  return uid;
}
