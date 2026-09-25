import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BusinessStatus,
  BusinessVerificationStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '@prisma/client';

import { FirebaseService } from '../../src/firebase/firebase.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { BillingService } from '../../src/modules/billing/billing.service';
import { BillingLimitsService } from '../../src/modules/billing/services/billing-limits.service';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { PrismaService } from '../../src/prisma/prisma.service';

import type { auth } from 'firebase-admin';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      upsert: jest.Mock;
    };
    location: {
      findUnique: jest.Mock;
    };
  };
  let firebaseAuth: { getUserByEmail: jest.Mock };

  const uid = 'firebase-uid-1';

  const firebaseUser = (overrides: Partial<auth.DecodedIdToken> = {}) =>
    ({
      uid,
      email: 'new@example.com',
      email_verified: false,
      ...overrides,
    }) as auth.DecodedIdToken;

  const p2002 = (target: string[]) =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target },
    });

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
      },
      location: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    firebaseAuth = { getUserByEmail: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: BillingService, useValue: {} },
        { provide: BillingLimitsService, useValue: {} },
        { provide: LaunchProgramService, useValue: {} },
        { provide: FirebaseService, useValue: { getAuth: () => firebaseAuth } },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  // ── getMe: verification gate ──────────────────────────────

  describe('getMe (verification history)', () => {
    type Gate = {
      latestStatus: BusinessVerificationStatus | null;
      hasApproved: boolean;
      canUseApp: boolean;
      nextAction: string;
    };

    // The gate is pure over the loaded user; getMe's billing half needs far more mocking than
    // these two fields are worth.
    const gate = (
      verifications: BusinessVerificationStatus[],
      requiresVerification = true,
      overrides: { status?: BusinessStatus; verificationWaivedAt?: Date | null } = {},
    ): Gate =>
      (
        service as unknown as { computeBusinessVerificationGate: (user: unknown) => Gate }
      ).computeBusinessVerificationGate({
        role: UserRole.BUSINESS_OWNER,
        business: {
          status: overrides.status ?? BusinessStatus.ACTIVE,
          verificationGraceDeadlineAt: null,
          verificationWaivedAt: overrides.verificationWaivedAt ?? null,
          category: { requiresVerification },
          // Loaded newest first.
          verifications: verifications.map((status) => ({ status })),
        },
      });

    it('reports no history for a business that never sent a request', () => {
      expect(gate([])).toMatchObject({ latestStatus: null, hasApproved: false });
    });

    it('reports the latest request and an earlier approval', () => {
      expect(
        gate([BusinessVerificationStatus.PENDING, BusinessVerificationStatus.APPROVED]),
      ).toMatchObject({ latestStatus: BusinessVerificationStatus.PENDING, hasApproved: true });
    });

    it('reports the history in a category without verification too', () => {
      expect(gate([BusinessVerificationStatus.REJECTED], false)).toMatchObject({
        latestStatus: BusinessVerificationStatus.REJECTED,
        hasApproved: false,
      });
    });

    // An admin's move into the category counted in place of verification: nothing to do, even
    // for a business that is not ACTIVE and has no grace deadline.
    it('lets a business whose verification an admin waived use the app', () => {
      expect(
        gate([], true, { status: BusinessStatus.PENDING, verificationWaivedAt: new Date() }),
      ).toMatchObject({ canUseApp: true, nextAction: 'NONE', hasApproved: true });
    });

    it('sends a PENDING business without a waiver or deadline to verification', () => {
      expect(gate([], true, { status: BusinessStatus.PENDING })).toMatchObject({
        canUseApp: false,
        nextAction: 'GO_TO_VERIFICATION',
      });
    });
  });

  // ── getMe: lastActiveAt telemetry ─────────────────────────

  describe('getMe (lastActiveAt)', () => {
    const THROTTLE_MS = 15 * 60 * 1000;

    // The stamp is fire-and-forget, so the assertions run after the pending microtasks flush.
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    const endUser = (lastActiveAt: Date | null) => ({
      id: 'user-1',
      authExternalId: uid,
      email: 'user@example.com',
      phone: null,
      username: null,
      role: UserRole.END_USER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      onboardingStep: null,
      lastActiveAt,
      business: null,
      avatar: null,
    });

    it('should stamp lastActiveAt for a user who has never been seen', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser(null));
      prisma.user.update.mockResolvedValue({});

      await service.getMe('user-1');
      await flush();

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { lastActiveAt: expect.any(Date) },
      });
    });

    it('should stamp lastActiveAt again once the throttle window has passed', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser(new Date(Date.now() - THROTTLE_MS - 1_000)));
      prisma.user.update.mockResolvedValue({});

      await service.getMe('user-1');
      await flush();

      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('should not stamp lastActiveAt inside the throttle window', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser(new Date(Date.now() - 60_000)));

      await service.getMe('user-1');
      await flush();

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should still return the profile when the lastActiveAt write fails', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser(null));
      prisma.user.update.mockRejectedValue(new Error('db down'));

      const me = await service.getMe('user-1');
      await flush();

      expect(me.user.id).toBe('user-1');
    });
  });

  // ── syncUser: creating a new user ─────────────────────────

  describe('syncUser (new user)', () => {
    it('should create the user without a phone when the phone is already taken', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // lookup by authExternalId
        .mockResolvedValueOnce({ id: 'other-user' }); // phone owner
      prisma.user.upsert.mockImplementation(({ create }: { create: Prisma.UserCreateInput }) =>
        Promise.resolve({ id: 'user-1', ...create }),
      );

      const user = await service.syncUser(firebaseUser(), { phone: '14375556666' });

      expect(user.phone).toBeNull();
      expect(prisma.user.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { authExternalId: uid },
          create: expect.objectContaining({ phone: null, status: UserStatus.ACTIVE }),
        }),
      );
    });

    it('should keep the phone when it is free', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // lookup by authExternalId
        .mockResolvedValueOnce(null); // phone owner
      prisma.user.upsert.mockImplementation(({ create }: { create: Prisma.UserCreateInput }) =>
        Promise.resolve({ id: 'user-1', ...create }),
      );

      const user = await service.syncUser(firebaseUser(), { phone: '14375556666' });

      expect(user.phone).toBe('14375556666');
    });

    it('should upsert on authExternalId so a repeated sync is idempotent', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.upsert.mockResolvedValue({ id: 'user-1', authExternalId: uid });

      await service.syncUser(firebaseUser(), {});
      await service.syncUser(firebaseUser(), {});

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.user.upsert).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { authExternalId: uid }, update: {} }),
      );
    });

    it('should turn a P2002 email conflict into a ConflictException instead of a 500', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.upsert.mockRejectedValue(p2002(['email']));

      await expect(service.syncUser(firebaseUser(), {})).rejects.toThrow(ConflictException);
    });

    it('should retry without the phone when it gets taken between check and insert', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // lookup by authExternalId
        .mockResolvedValueOnce(null); // phone is free at check time
      prisma.user.upsert.mockRejectedValue(p2002(['phone']));
      prisma.user.create.mockImplementation(({ data }: { data: Prisma.UserCreateInput }) =>
        Promise.resolve({ id: 'user-1', ...data }),
      );

      const user = await service.syncUser(firebaseUser(), { phone: '14375556666' });

      expect(user.phone).toBeNull();
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ phone: null }),
      });
    });

    it('should rethrow unknown Prisma errors untouched', async () => {
      const unknown = new Error('connection lost');
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.upsert.mockRejectedValue(unknown);

      await expect(service.syncUser(firebaseUser(), {})).rejects.toThrow(unknown);
    });
  });

  // ── syncUser: updating an existing user ───────────────────

  describe('syncUser (existing user)', () => {
    it('should still reject a taken phone on update — no orphan is possible there', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'user-1',
          status: UserStatus.ACTIVE,
          phone: null,
          role: null,
          username: 'Old name',
          emailVerified: true,
          onboardingStep: 1,
        })
        .mockResolvedValueOnce({ id: 'other-user' }); // phone owner

      await expect(service.syncUser(firebaseUser(), { phone: '14375556666' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ── checkAvailability ────────────────────────────────────

  describe('checkAvailability', () => {
    it('should report both as available when nothing is taken', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      firebaseAuth.getUserByEmail.mockRejectedValue({ code: 'auth/user-not-found' });

      await expect(
        service.checkAvailability({ email: 'free@example.com', phone: '14375556666' }),
      ).resolves.toEqual({ emailAvailable: true, phoneAvailable: true });
    });

    it('should report the phone as taken when another user owns it', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({ id: 'other-user' }) // phone owner
        .mockResolvedValueOnce(null); // email owner
      firebaseAuth.getUserByEmail.mockRejectedValue({ code: 'auth/user-not-found' });

      await expect(
        service.checkAvailability({ email: 'free@example.com', phone: '14375556666' }),
      ).resolves.toEqual({ emailAvailable: true, phoneAvailable: false });
    });

    it('should report the email as taken for an orphan: present in Firebase, absent in the database', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      firebaseAuth.getUserByEmail.mockResolvedValue({ uid: 'orphan-uid' });

      await expect(service.checkAvailability({ email: 'Orphan@Example.com' })).resolves.toEqual({
        emailAvailable: false,
        phoneAvailable: true,
      });
      expect(firebaseAuth.getUserByEmail).toHaveBeenCalledWith('orphan@example.com');
    });

    it('should not hit Firebase when the email already exists in the database', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });

      await expect(service.checkAvailability({ email: 'taken@example.com' })).resolves.toEqual({
        emailAvailable: false,
        phoneAvailable: true,
      });
      expect(firebaseAuth.getUserByEmail).not.toHaveBeenCalled();
    });

    it('should rethrow unexpected Firebase errors instead of reporting availability', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      firebaseAuth.getUserByEmail.mockRejectedValue({ code: 'auth/internal-error' });

      await expect(service.checkAvailability({ email: 'free@example.com' })).rejects.toEqual({
        code: 'auth/internal-error',
      });
    });
  });
});
