import { BusinessStatus, User, UserRole } from '@prisma/client';

import { AccountMode } from '../utils/account-mode.util';

export type BusinessGateContext = {
  businessId: string | null;
  businessStatus: BusinessStatus | null;
  verificationGraceDeadlineAt: Date | null;
  requiresVerification: boolean | null;
  /** An admin's move counted in place of verification — see `Business.verificationWaivedAt`. */
  verificationWaived: boolean;
};

export type AuthedRequestGate = {
  role: UserRole | null;
  /** What the client asked for via `X-Account-Mode`; `null` when it sent nothing usable. */
  accountMode: AccountMode | null;
  /** The role this request acts as — see `resolveEffectiveRole`. Authorization reads this. */
  effectiveRole: UserRole | null;
  onboardingStep: number | null;
  business: BusinessGateContext;
};

export type AuthedRequestContext = {
  user: User;
  gate: AuthedRequestGate;
};
