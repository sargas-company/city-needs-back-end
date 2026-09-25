// src/modules/auth/auth.service.ts
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BusinessStatus,
  BusinessVerificationStatus,
  Prisma,
  User,
  UserRole,
  UserStatus,
  VideoProcessingStatus,
} from '@prisma/client';
import * as admin from 'firebase-admin';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { BillingService, BusinessPlan } from '../billing/billing.service';
import { AuthMeDto, BusinessVerificationNextAction } from './dto/auth-me.dto';
import { AuthSyncRequestDto } from './dto/auth-sync-request.dto';
import { CheckAvailabilityDto, CheckAvailabilityResultDto } from './dto/check-availability.dto';
import { UserDto } from './dto/user.dto';
import { BillingLimitsService } from '../billing/services/billing-limits.service';
import { LaunchProgramService } from '../launch-program/launch-program.service';

const LAST_ACTIVE_THROTTLE_MS = 15 * 60 * 1000;

type MeLoadedUser = Prisma.UserGetPayload<{
  include: {
    business: {
      include: {
        address: true;
        logo: true;
        category: true;
        location: true;
        businessVideo: true;
        businessCategories: { select: { categoryId: true } };
        verifications: { select: { status: true }; orderBy: { createdAt: 'desc' } };
      };
    };
  };
}>;

type UserWithAvatar = User & {
  avatar?: {
    url: string;
  } | null;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly billingLimitsService: BillingLimitsService,
    private readonly launchProgramService: LaunchProgramService,
    private readonly firebaseService: FirebaseService,
  ) {}

  async getMe(userId: string): Promise<AuthMeDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        avatar: true,
        business: {
          include: {
            address: true,
            logo: true,
            category: true,
            location: true,
            businessVideo: true,
            businessCategories: { select: { categoryId: true } },
            // Newest first: the gate reports the latest request. A business has a handful.
            verifications: { select: { status: true }, orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        errorCode: 'USER_NOT_SYNCED',
        message: 'User is not synced',
      });
    }

    this.touchLastActiveAt(user);

    const location = await this.prisma.location.findUnique({
      where: { userId: user.id },
    });

    const locationDto = location
      ? {
          lat: location.lat,
          lng: location.lng,
          source: location.source,
          provider: location.provider ?? null,
          placeId: location.placeId ?? null,
          formattedAddress: location.formattedAddress ?? null,
          updatedAt: location.updatedAt.toISOString(),
        }
      : null;

    const userDto = this.mapToUserDto(user);

    const business = user.business
      ? {
          id: user.business.id,
          name: user.business.name,
          description: user.business.description,
          phone: user.business.phone,
          email: user.business.email,
          price: user.business.price,
          status: user.business.status,
          categoryId: user.business.categoryId,
          additionalCategoryIds: user.business.businessCategories
            .map((row) => row.categoryId)
            .filter((id) => id !== user.business?.categoryId),
          verificationGraceDeadlineAt: user.business.verificationGraceDeadlineAt,
          addressId: user.business.address?.id ?? null,
          address: user.business.address
            ? {
                id: user.business.address.id,
                countryCode: user.business.address.countryCode,
                city: user.business.address.city,
                state: user.business.address.state,
                addressLine1: user.business.address.addressLine1,
                addressLine2: user.business.address.addressLine2 ?? null,
                zip: user.business.address.zip ?? null,
              }
            : null,
          logoId: user.business.logoId ?? null,
          logo: user.business.logo
            ? {
                id: user.business.logo.id,
                url: user.business.logo.url,
                type: user.business.logo.type,
                mimeType: user.business.logo.mimeType ?? null,
                sizeBytes: user.business.logo.sizeBytes ?? null,
                originalName: user.business.logo.originalName ?? null,
              }
            : null,
          category: user.business.category
            ? {
                id: user.business.category.id,
                title: user.business.category.title,
                slug: user.business.category.slug,
                description: user.business.category.description ?? null,
              }
            : null,
          location: user.business.location
            ? {
                lat: user.business.location.lat,
                lng: user.business.location.lng,
                source: user.business.location.source,
                provider: user.business.location.provider ?? null,
                placeId: user.business.location.placeId ?? null,
                formattedAddress: user.business.location.formattedAddress ?? null,
                updatedAt: user.business.location.updatedAt.toISOString(),
              }
            : null,
          video: user.business.businessVideo
            ? {
                id: user.business.businessVideo.id,
                processingStatus: user.business.businessVideo.processingStatus,
                processedUrl:
                  user.business.businessVideo.processingStatus === VideoProcessingStatus.READY
                    ? user.business.businessVideo.processedUrl
                    : null,
                thumbnailUrl:
                  user.business.businessVideo.processingStatus === VideoProcessingStatus.READY
                    ? user.business.businessVideo.thumbnailUrl
                    : null,
                durationSeconds: user.business.businessVideo.durationSeconds,
                width: user.business.businessVideo.width,
                height: user.business.businessVideo.height,
                status: user.business.businessVideo.status,
              }
            : null,
          serviceOnSite: user.business.serviceOnSite,
          serviceInStudio: user.business.serviceInStudio,
          bookingMode: user.business.bookingMode,
          serviceAreaType: user.business.serviceAreaType,
          serviceRadiusKm: user.business.serviceRadiusKm,
          acceptsLongDistance: user.business.acceptsLongDistance,
        }
      : null;

    const verification = this.computeBusinessVerificationGate(user);

    let billing: AuthMeDto['billing'] = null;

    if (user.role === UserRole.BUSINESS_OWNER && user.business) {
      const businessId = user.business.id;
      const launchProgram = await this.launchProgramService.getLaunchProgramForMe(businessId);
      const sub = await this.prisma.billingSubscription.findFirst({
        where: {
          businessId,
          status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID'] },
        },
        include: { price: true },
        orderBy: { createdAt: 'desc' },
      });

      let plan: BusinessPlan;
      let isInGracePeriod = false;

      if (!sub) {
        plan = BusinessPlan.FREE;
      } else if (sub.status === 'ACTIVE' || sub.status === 'TRIALING') {
        plan = BusinessPlan.PAID;
      } else if (sub.status === 'PAST_DUE') {
        isInGracePeriod = this.billingService.isInGracePeriod(sub.currentPeriodEndAt);
        plan = isInGracePeriod ? BusinessPlan.PAID : BusinessPlan.FREE;
      } else {
        plan = BusinessPlan.FREE;
      }

      const limits = await this.billingLimitsService.getBusinessLimits(businessId);

      const activeReelsCount = await this.prisma.reel.count({
        where: { businessId, status: 'ACTIVE' },
      });

      const subscription = sub
        ? {
            status: sub.status as any,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            currentPeriodStartAt: sub.currentPeriodStartAt,
            currentPeriodEndAt: sub.currentPeriodEndAt,
            price: {
              amount: sub.price.amount,
              currency: sub.price.currency,
              interval: sub.price.interval,
              intervalCount: sub.price.intervalCount,
            },
          }
        : null;

      billing = {
        plan,
        isInGracePeriod,
        limits: { reels: limits.reels },
        usage: { reels: activeReelsCount },
        subscription,
        launchProgram,
      };
    }

    return {
      user: userDto,
      business,
      verification,
      location: locationDto,
      billing,
    };
  }

  /**
   * Activity telemetry for the admin business-activity report. `/auth/me` is hit on login and on
   * every session restore, so it is throttled to one write per LAST_ACTIVE_THROTTLE_MS. Fire and
   * forget on purpose: telemetry must never delay or break the auth response.
   */
  private touchLastActiveAt(user: User): void {
    const isFresh =
      user.lastActiveAt !== null &&
      Date.now() - user.lastActiveAt.getTime() < LAST_ACTIVE_THROTTLE_MS;

    if (isFresh) return;

    void this.prisma.user
      .update({
        where: { id: user.id },
        data: { lastActiveAt: new Date() },
      })
      .catch((error: unknown) => {
        this.logger.warn(`Failed to update lastActiveAt for user ${user.id}: ${String(error)}`);
      });
  }

  /**
   * Gate logic v1 (Stage 2):
   * - Uses business.category.requiresVerification + business.verificationGraceDeadlineAt + business.status
   * - No business_verifications history yet (WAIT_REVIEW/RESUBMIT later)
   */
  private computeBusinessVerificationGate(user: MeLoadedUser): AuthMeDto['verification'] {
    if (user.role !== UserRole.BUSINESS_OWNER) return null;
    if (!user.business) return null;

    // Independent of the category, so the app can show "under review" or skip the lock on a
    // category that requires verification before trying a move the backend would refuse.
    const { verifications } = user.business;
    const waived = user.business.verificationWaivedAt !== null;
    const history = {
      latestStatus: verifications[0]?.status ?? null,
      // An admin's waiver opens the same doors as an approval, the direct category move included.
      hasApproved:
        waived || verifications.some((v) => v.status === BusinessVerificationStatus.APPROVED),
    };

    const category = user.business.category;
    if (!category) {
      // should not happen if onboarding is correct
      return {
        requiresVerification: false,
        graceDeadlineAt: null,
        graceExpired: false,
        status: user.business.status,
        canUseApp: true,
        nextAction: BusinessVerificationNextAction.NONE,
        ...history,
      };
    }

    const requiresVerification = category.requiresVerification;

    if (!requiresVerification) {
      return {
        requiresVerification: false,
        graceDeadlineAt: null,
        graceExpired: false,
        status: user.business.status,
        canUseApp: true,
        nextAction: BusinessVerificationNextAction.NONE,
        ...history,
      };
    }

    // Active, or verification waived by an admin's move => always can use. A waived business
    // has no grace deadline to show.
    if (user.business.status === BusinessStatus.ACTIVE || waived) {
      return {
        requiresVerification: true,
        graceDeadlineAt: user.business.verificationGraceDeadlineAt ?? null,
        graceExpired: false,
        status: user.business.status,
        canUseApp: true,
        nextAction: BusinessVerificationNextAction.NONE,
        ...history,
      };
    }

    const deadline = user.business.verificationGraceDeadlineAt;
    const now = new Date();

    // If deadline is missing, treat as "immediate" (safe default)
    const graceExpired = !deadline ? true : now >= deadline;
    const canUseApp = !graceExpired;

    return {
      requiresVerification: true,
      graceDeadlineAt: deadline ?? null,
      graceExpired,
      status: user.business.status,
      canUseApp,
      nextAction: canUseApp
        ? BusinessVerificationNextAction.NONE
        : BusinessVerificationNextAction.GO_TO_VERIFICATION,
      ...history,
    };
  }

  /**
   * Sync user from Firebase:
   * - if not exists -> create
   * - if exists -> update soft fields (username, phone, emailVerified),
   *   role only if null; if role was null and becomes non-null -> onboardingStep = 1 (if null)
   */
  async syncUser(
    firebaseUser: admin.auth.DecodedIdToken,
    payload: AuthSyncRequestDto,
  ): Promise<User> {
    this.logger.debug(`Sync user started`, AuthService.name);
    const uid = firebaseUser.uid;

    if (!uid) {
      this.logger.warn('Firebase uid is missing', AuthService.name);
      throw new BadRequestException('Firebase uid is missing');
    }

    const email = firebaseUser.email ?? null;
    const rawFirebaseName = (firebaseUser as any).name;
    const firebaseName =
      typeof rawFirebaseName === 'string' && rawFirebaseName.trim().length > 0
        ? rawFirebaseName.trim()
        : null;
    const emailVerifiedFromFirebase = !!firebaseUser.email_verified;

    const normalizedPhone =
      payload.phone && payload.phone.trim() !== '' ? payload.phone.trim() : null;

    const existing = await this.prisma.user.findUnique({
      where: { authExternalId: uid },
    });

    const requestedRole = payload.role ?? null;
    if (requestedRole === UserRole.ADMIN) {
      this.logger.warn('Attempt to set ADMIN role via auth sync', AuthService.name);
      throw new BadRequestException('Cannot set ADMIN role via auth sync');
    }

    if (!existing) {
      this.logger.log(`Creating new user from Firebase uid=${uid}`, AuthService.name);

      // A phone conflict must NOT break creation: the Firebase account already exists by now,
      // so throwing a 409 here leaves an orphan — a Firebase user with no row in our database
      // The client checks availability up front via
      // POST /auth/check-availability; this is the graceful degradation for what slips through.
      let phoneToSet = normalizedPhone;
      if (normalizedPhone) {
        const phoneOwner = await this.prisma.user.findUnique({ where: { phone: normalizedPhone } });
        if (phoneOwner) {
          this.logger.warn(
            `Phone ${normalizedPhone} already in use, creating uid=${uid} without phone`,
            AuthService.name,
          );
          phoneToSet = null;
        }
      }

      const data: Prisma.UserCreateInput = {
        authExternalId: uid,
        email,
        phone: phoneToSet,
        username: payload.username ?? firebaseName,
        status: UserStatus.ACTIVE,
        emailVerified: emailVerifiedFromFirebase,
        ...(requestedRole ? { role: requestedRole } : {}),
      };

      const user = await this.createUserFromFirebase(uid, email, data);
      this.logger.log(
        `User created: id=${user.id}, uid=${uid}, role=${user.role}, emailVerified=${user.emailVerified}`,
        AuthService.name,
      );
      return user;
    }

    if (existing.status === UserStatus.SUSPENDED) {
      this.logger.warn(
        `Suspended user tried to sync: id=${existing.id}, uid=${uid}`,
        AuthService.name,
      );
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'USER_SUSPENDED',
        message: 'User is suspended',
      });
    }

    if (existing.status === UserStatus.DELETED) {
      this.logger.warn(
        `Deleted user tried to sync: id=${existing.id}, uid=${uid}`,
        AuthService.name,
      );
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'USER_DELETED',
        message: 'User is deleted',
      });
    }

    const updateData: Prisma.UserUpdateInput = {};

    if (payload.username !== undefined) {
      updateData.username = payload.username;
    } else if (!existing.username && firebaseName) {
      updateData.username = firebaseName;
    }

    if (existing.role === null && requestedRole) {
      updateData.role = requestedRole;

      if (existing.onboardingStep === null) {
        updateData.onboardingStep = 1;
      }
    }

    if (existing.phone === null && normalizedPhone) {
      const phoneOwner = await this.prisma.user.findUnique({ where: { phone: normalizedPhone } });
      if (phoneOwner && phoneOwner.id !== existing.id) {
        throw new ConflictException('Phone already in use');
      }
      updateData.phone = normalizedPhone;
    }

    if (emailVerifiedFromFirebase && !existing.emailVerified) {
      updateData.emailVerified = true;
    }

    const updatedFields = Object.keys(updateData);

    if (updatedFields.length === 0) {
      this.logger.debug(`User sync no-op: id=${existing.id}, uid=${uid}`, AuthService.name);
      return existing;
    }

    this.logger.debug(
      `Updating user: id=${existing.id}, uid=${uid}, fields=[${updatedFields.join(', ')}]`,
      AuthService.name,
    );

    const updated = await this.prisma.user.update({
      where: { id: existing.id },
      data: updateData,
    });

    this.logger.debug(`User updated successfully: id=${updated.id}, uid=${uid}`, AuthService.name);

    return updated;
  }

  /**
   * Creates the database row for a freshly registered Firebase user.
   *
   * Upserts on authExternalId so a double submit or a client retry cannot produce two rows,
   * and turns unique-constraint violations into meaningful HTTP errors instead of a raw 500
   * (docs/auth-signup-orphan-fix.md §7.3).
   */
  private async createUserFromFirebase(
    uid: string,
    email: string | null,
    data: Prisma.UserCreateInput,
  ): Promise<User> {
    try {
      return await this.prisma.user.upsert({
        where: { authExternalId: uid },
        create: data,
        update: {},
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const rawTarget = e.meta?.target;
        const target = Array.isArray(rawTarget)
          ? (rawTarget as string[])
          : typeof rawTarget === 'string'
            ? [rawTarget]
            : [];

        if (target.some((field) => field.includes('email'))) {
          // Deliberately NOT re-linking the existing row to this uid: the email is unverified at
          // sign-up time, so that would allow taking over somebody else's account. Handled manually.
          this.logger.error(
            `Email ${email} already linked to another authExternalId (uid=${uid})`,
            AuthService.name,
          );
          throw new ConflictException(
            'This email is already linked to another account. Please contact support.',
          );
        }

        if (target.some((field) => field.includes('phone'))) {
          // Race: the phone was taken between the availability check and the insert — retry without it.
          this.logger.warn(
            `Phone taken concurrently, recreating uid=${uid} without phone`,
            AuthService.name,
          );
          return this.prisma.user.create({ data: { ...data, phone: null } });
        }
      }

      throw e;
    }
  }

  /**
   * Tells the client whether an email/phone can be used, BEFORE it creates the Firebase account.
   * This removes the main cause of orphans: a sync that fails after the Firebase user already exists.
   */
  async checkAvailability(dto: CheckAvailabilityDto): Promise<CheckAvailabilityResultDto> {
    let emailAvailable = true;
    let phoneAvailable = true;

    if (dto.phone) {
      const phoneOwner = await this.prisma.user.findUnique({ where: { phone: dto.phone } });
      phoneAvailable = !phoneOwner;
    }

    if (dto.email) {
      const normalizedEmail = dto.email.trim().toLowerCase();
      const emailOwner = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });

      if (emailOwner) {
        emailAvailable = false;
      } else {
        // Firebase is the source of truth for email availability: it can hold orphans that
        // have no row in our database, and those still make the email unusable for sign-up.
        try {
          await this.firebaseService.getAuth().getUserByEmail(normalizedEmail);
          emailAvailable = false;
        } catch (e) {
          if ((e as { code?: string })?.code !== 'auth/user-not-found') throw e;
        }
      }
    }

    return { emailAvailable, phoneAvailable };
  }

  async getUserByFirebaseUid(firebaseUser: admin.auth.DecodedIdToken): Promise<User> {
    const uid = firebaseUser.uid;
    if (!uid) {
      throw new BadRequestException('Firebase uid is missing');
    }

    const user = await this.prisma.user.findUnique({
      where: { authExternalId: uid },
    });

    if (!user) {
      this.logger.warn(`Not synced user tried to get me: uid=${uid}`, AuthService.name);
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        errorCode: 'USER_NOT_SYNCED',
        message: 'User is not synced',
      });
    }

    return user;
  }

  mapToUserDto(user: UserWithAvatar): UserDto {
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      username: user.username,
      avatar: user.avatar?.url ?? null,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified,
      lastVerificationEmailSentAt: user.lastVerificationEmailSentAt,
      onboardingStep: user.onboardingStep,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
