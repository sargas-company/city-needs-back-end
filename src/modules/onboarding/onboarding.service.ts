// src/modules/onboarding/onboarding.service.ts
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  BusinessStatus,
  BusinessVerificationStatus,
  FileType,
  Prisma,
  User,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CITIES, City } from 'src/common/config/cities.config';
import { verificationGraceDeadlineFor } from 'src/modules/business/change-business-categories';
import { appendServiceAreaSnapshot } from 'src/modules/business/service-area-history';
import { BusinessHoursService } from 'src/modules/business-hours/business-hours.service';
import { resolveBusinessCategorySelection } from 'src/modules/categories/business-category-selection';
import { REALTORS_CATEGORY_SLUG } from 'src/modules/categories/categories.constants';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  AddressPayloadDto,
  BusinessProfilePayloadDto,
  BusinessVerificationSubmitPayloadDto,
  CategoriesPayloadDto,
  OnboardingSubmitDto,
} from './dto/onboarding-submit.dto';
import { OnboardingAction, OnboardingStatus } from './types/onboarding.types';
import { LaunchProgramService } from '../launch-program/launch-program.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UploadSessionsService } from '../upload-sessions/upload-sessions.service';

type LoadedUser = Prisma.UserGetPayload<{
  include: {
    address: { select: { id: true } };
    business: {
      select: {
        id: true;
        address: { select: { id: true } };
        logoId: true;
        status: true;
        verificationGraceDeadlineAt: true;
        verificationWaivedAt: true;
        category: { select: { id: true; requiresVerification: true } };
      };
    };
  };
}>;

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadSessions: UploadSessionsService,
    private readonly businessHours: BusinessHoursService,
    private readonly launchProgramService: LaunchProgramService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async submit(dbUser: User, dto: OnboardingSubmitDto) {
    const uid = dbUser.authExternalId;
    if (!uid) throw new BadRequestException('Firebase uid is missing');

    const user = await this.loadUser(uid);

    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'USER_SUSPENDED',
        message: 'User is suspended',
      });
    }
    if (user.status === UserStatus.DELETED) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'USER_DELETED',
        message: 'User is deleted',
      });
    }

    if (user.role === null) {
      throw new ConflictException('User role is not selected. Call /auth/sync with role first.');
    }

    const payload = this.normalizePayload(dto.payload);
    const status = this.computeStatus(user);

    if (!status.allowedActions.includes(dto.action)) {
      throw new ConflictException(
        `Action ${dto.action} is not allowed in current onboarding state. Current action: ${status.allowedActions[0]}`,
      );
    }

    if (dto.action === OnboardingAction.BUSINESS_FILES) {
      await this.handleBusinessFiles(dbUser);
    } else {
      await this.prisma.$transaction(async (tx) => {
        switch (dto.action) {
          case OnboardingAction.CUSTOMER_ADDRESS:
            await this.handleCustomerAddress(tx, user, payload);
            return;

          case OnboardingAction.CUSTOMER_CATEGORIES:
            await this.handleCustomerCategories(tx, user, payload);
            return;

          case OnboardingAction.BUSINESS_PROFILE:
            await this.handleBusinessProfile(tx, user, payload);
            return;

          case OnboardingAction.BUSINESS_ADDRESS:
            await this.handleBusinessAddress(tx, user, payload);
            return;

          case OnboardingAction.BUSINESS_VERIFICATION_SUBMIT:
            await this.handleBusinessVerificationSubmit(tx, user, payload);
            return;

          case OnboardingAction.BUSINESS_VERIFICATION_SKIP:
            await this.handleBusinessVerificationSkip(tx, user);
            return;

          default:
            throw new BadRequestException('Unknown onboarding action');
        }
      });
    }

    const reloaded = await this.loadUser(uid);
    const nextStatus = this.computeStatus(reloaded);

    // The verification steps are where onboarding activates a business. From then on it matches
    // needs, including the ones already sitting in the marketplace — which only a rematch finds.
    // Queued after the transaction has committed; the job itself skips a business that is not
    // ACTIVE, so a submit that left it PENDING costs nothing.
    if (
      (dto.action === OnboardingAction.BUSINESS_VERIFICATION_SUBMIT ||
        dto.action === OnboardingAction.BUSINESS_VERIFICATION_SKIP) &&
      reloaded.business?.status === BusinessStatus.ACTIVE
    ) {
      // No pushes: a business finishing onboarding sees the marketplace in its feed.
      await this.notificationsService.queueBusinessRematch(reloaded.business.id, {
        notifyNewMatches: false,
      });
    }

    return {
      user: {
        id: reloaded.id,
        role: reloaded.role,
        onboardingStep: reloaded.onboardingStep,
        addressId: reloaded.address?.id ?? null,
        businessId: reloaded.business?.id ?? null,
      },
      onboarding: nextStatus,
    };
  }

  private computeStatus(user: LoadedUser): OnboardingStatus {
    if (user.role === null) {
      return {
        isCompleted: false,
        role: null,
        currentStep: null,
        totalSteps: null,
        allowedActions: [],
        requiredScreen: OnboardingAction.CUSTOMER_ADDRESS,
      };
    }

    const totalSteps = user.role === UserRole.END_USER ? 2 : 4;

    if (user.onboardingStep === null) {
      return {
        isCompleted: true,
        role: user.role,
        currentStep: null,
        totalSteps,
        allowedActions: [],
        requiredScreen: null,
      };
    }

    if (user.role === UserRole.END_USER) {
      if (user.onboardingStep === 1) {
        return {
          isCompleted: false,
          role: user.role,
          currentStep: 1,
          totalSteps,
          allowedActions: [OnboardingAction.CUSTOMER_ADDRESS],
          requiredScreen: OnboardingAction.CUSTOMER_ADDRESS,
        };
      }

      if (user.onboardingStep === 2) {
        if (!user.address) {
          return {
            isCompleted: false,
            role: user.role,
            currentStep: 1,
            totalSteps,
            allowedActions: [OnboardingAction.CUSTOMER_ADDRESS],
            requiredScreen: OnboardingAction.CUSTOMER_ADDRESS,
          };
        }

        return {
          isCompleted: false,
          role: user.role,
          currentStep: 2,
          totalSteps,
          allowedActions: [OnboardingAction.CUSTOMER_CATEGORIES],
          requiredScreen: OnboardingAction.CUSTOMER_CATEGORIES,
        };
      }
    }

    if (user.role === UserRole.BUSINESS_OWNER) {
      if (user.onboardingStep === 1) {
        return {
          isCompleted: false,
          role: user.role,
          currentStep: 1,
          totalSteps,
          allowedActions: [OnboardingAction.BUSINESS_PROFILE],
          requiredScreen: OnboardingAction.BUSINESS_PROFILE,
        };
      }

      if (user.onboardingStep === 2) {
        if (!user.business?.id) {
          return {
            isCompleted: false,
            role: user.role,
            currentStep: 1,
            totalSteps,
            allowedActions: [OnboardingAction.BUSINESS_PROFILE],
            requiredScreen: OnboardingAction.BUSINESS_PROFILE,
          };
        }

        return {
          isCompleted: false,
          role: user.role,
          currentStep: 2,
          totalSteps,
          allowedActions: [OnboardingAction.BUSINESS_ADDRESS],
          requiredScreen: OnboardingAction.BUSINESS_ADDRESS,
        };
      }

      if (user.onboardingStep === 3) {
        if (!user.business?.id) {
          return {
            isCompleted: false,
            role: user.role,
            currentStep: 1,
            totalSteps,
            allowedActions: [OnboardingAction.BUSINESS_PROFILE],
            requiredScreen: OnboardingAction.BUSINESS_PROFILE,
          };
        }

        return {
          isCompleted: false,
          role: user.role,
          currentStep: 3,
          totalSteps,
          allowedActions: [OnboardingAction.BUSINESS_FILES],
          requiredScreen: OnboardingAction.BUSINESS_FILES,
        };
      }

      if (user.onboardingStep === 4) {
        if (!user.business?.id) {
          return {
            isCompleted: false,
            role: user.role,
            currentStep: 1,
            totalSteps,
            allowedActions: [OnboardingAction.BUSINESS_PROFILE],
            requiredScreen: OnboardingAction.BUSINESS_PROFILE,
          };
        }

        // An admin's waiver lifts the requirement, as it does everywhere else.
        const requiresVerification =
          user.business?.category?.requiresVerification === true &&
          !user.business.verificationWaivedAt;
        const deadline = user.business?.verificationGraceDeadlineAt ?? null;
        const graceExpired = !deadline || deadline.getTime() <= Date.now();

        const skipAllowed = !(requiresVerification && graceExpired);

        const allowedActions: OnboardingAction[] = [OnboardingAction.BUSINESS_VERIFICATION_SUBMIT];
        if (skipAllowed) allowedActions.push(OnboardingAction.BUSINESS_VERIFICATION_SKIP);

        return {
          isCompleted: false,
          role: user.role,
          currentStep: 4,
          totalSteps,
          allowedActions,
          requiredScreen: OnboardingAction.BUSINESS_VERIFICATION_SUBMIT,
        };
      }
    }

    return {
      isCompleted: false,
      role: user.role,
      currentStep: user.onboardingStep,
      totalSteps,
      allowedActions: [],
      requiredScreen:
        user.role === UserRole.END_USER
          ? OnboardingAction.CUSTOMER_ADDRESS
          : OnboardingAction.BUSINESS_PROFILE,
    };
  }

  // HANDLERS

  private async handleCustomerAddress(
    tx: Prisma.TransactionClient,
    user: LoadedUser,
    payload: any,
  ) {
    const dto = await this.validatePayload(AddressPayloadDto, payload);

    if (dto.countryCode !== 'CA') throw new BadRequestException('Only CA countryCode is supported');

    if (!(dto.city in CITIES)) {
      throw new BadRequestException(
        `Customer city must be one of: ${Object.keys(CITIES).join(', ')}`,
      );
    }

    const city = dto.city as City;
    const { state } = CITIES[city];

    if (user.address) {
      await tx.user.update({ where: { id: user.id }, data: { onboardingStep: 2 } });
      return;
    }

    await tx.address.create({
      data: {
        countryCode: dto.countryCode,
        city: dto.city,
        state: state,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2 ?? null,
        zip: dto.zip ?? null,
        userId: user.id,
      },
    });

    await tx.user.update({
      where: { id: user.id },
      data: { onboardingStep: 2 },
    });
  }

  private async handleCustomerCategories(
    tx: Prisma.TransactionClient,
    user: LoadedUser,
    payload: any,
  ) {
    const dto = await this.validatePayload(CategoriesPayloadDto, payload);

    if (!user.address) throw new ConflictException('Address is required before categories');

    const found = await tx.category.count({ where: { id: { in: dto.categoryIds } } });
    if (found !== dto.categoryIds.length)
      throw new BadRequestException('Some categories do not exist');

    await tx.userCategory.deleteMany({ where: { userId: user.id } });
    await tx.userCategory.createMany({
      data: dto.categoryIds.map((categoryId) => ({ userId: user.id, categoryId })),
      skipDuplicates: true,
    });

    await tx.user.update({ where: { id: user.id }, data: { onboardingStep: null } });
  }

  private async handleBusinessProfile(
    tx: Prisma.TransactionClient,
    user: LoadedUser,
    payload: any,
  ) {
    const dto = await this.validatePayload(BusinessProfilePayloadDto, payload);

    const { primary: category, categoryIds } = await resolveBusinessCategorySelection(
      tx,
      dto.categoryId,
      dto.additionalCategoryIds,
    );

    if (category.slug !== REALTORS_CATEGORY_SLUG && dto.price == null) {
      throw new BadRequestException('Price is required');
    }

    const verificationGraceDeadlineAt = verificationGraceDeadlineFor(category);

    if (user.business?.id) {
      await tx.user.update({ where: { id: user.id }, data: { onboardingStep: 2 } });
      return;
    }

    const business = await tx.business.create({
      data: {
        ownerUserId: user.id,
        name: dto.name,
        description: dto.description,
        phone: dto.phone,
        email: dto.email,
        price: dto.price,
        categoryId: category.id,
        verificationGraceDeadlineAt,
      },
    });

    // Search, need matching and reels look only at this table, so the primary category is
    // duplicated here too -- without it the new business would be found nowhere.
    await tx.businessCategory.createMany({
      data: categoryIds.map((categoryId) => ({ businessId: business.id, categoryId })),
    });

    // The row that covers the business from its very first day. It carries no point yet -- the
    // address step below is what supplies one -- which is exactly right: until then the business
    // has no service area, and the report must not measure that period against a location it
    // only acquired later.
    await appendServiceAreaSnapshot(tx, {
      businessId: business.id,
      serviceAreaType: business.serviceAreaType,
      serviceRadiusKm: business.serviceRadiusKm,
      lat: null,
      lng: null,
      validFrom: business.createdAt,
    });

    if (Array.isArray(dto.businessHours)) {
      await this.businessHours.setBusinessHoursTx(tx, business.id, dto.businessHours);
    }

    await tx.user.update({ where: { id: user.id }, data: { onboardingStep: 2 } });
  }

  private async handleBusinessAddress(
    tx: Prisma.TransactionClient,
    user: LoadedUser,
    payload: any,
  ) {
    const dto = await this.validatePayload(AddressPayloadDto, payload);

    if (dto.countryCode !== 'CA') {
      throw new BadRequestException('Only CA countryCode is supported');
    }

    if (!(dto.city in CITIES)) {
      throw new BadRequestException(
        `Business city must be one of: ${Object.keys(CITIES).join(', ')}`,
      );
    }

    if (typeof dto.lat !== 'number' || typeof dto.lng !== 'number') {
      throw new BadRequestException('Business location coordinates (lat/lng) are required');
    }

    const city = dto.city as City;
    const { timeZone, state } = CITIES[city];

    const business = await tx.business.findUnique({
      where: { ownerUserId: user.id },
      select: {
        id: true,
        address: { select: { id: true } },
        serviceAreaType: true,
        serviceRadiusKm: true,
      },
    });

    if (!business) {
      throw new ConflictException('Business must exist before business address');
    }

    if (business.address) {
      await tx.user.update({
        where: { id: user.id },
        data: { onboardingStep: 3 },
      });
      return;
    }

    await tx.address.create({
      data: {
        countryCode: dto.countryCode,
        city,
        state,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2 ?? null,
        zip: dto.zip ?? null,
        businessId: business.id,
      },
    });

    await tx.location.create({
      data: {
        businessId: business.id,
        lat: dto.lat,
        lng: dto.lng,
        source: 'manual',
      },
    });

    // Getting a location changes the service area as much as changing the radius does: the
    // business goes from matching nothing to matching a disc. Carries the radius forward
    // unchanged -- a snapshot is always the whole area, not the half that moved.
    await appendServiceAreaSnapshot(tx, {
      businessId: business.id,
      serviceAreaType: business.serviceAreaType,
      serviceRadiusKm: business.serviceRadiusKm,
      lat: dto.lat,
      lng: dto.lng,
    });

    await tx.business.update({
      where: { id: business.id },
      data: {
        timeZone,
      },
    });

    await tx.user.update({
      where: { id: user.id },
      data: { onboardingStep: 3 },
    });
  }

  private async handleBusinessFiles(user: User) {
    await this.uploadSessions.commitDraftForOnboarding(user);

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: user.id },
      select: { id: true },
    });

    if (!business) {
      await this.prisma.user.update({ where: { id: user.id }, data: { onboardingStep: null } });
      return;
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { onboardingStep: 4 } });
  }

  private async handleBusinessVerificationSkip(tx: Prisma.TransactionClient, user: LoadedUser) {
    if (user.role !== UserRole.BUSINESS_OWNER) {
      throw new ForbiddenException('Only BUSINESS_OWNER can skip verification step');
    }

    const business = await tx.business.findUnique({
      where: { ownerUserId: user.id },
      select: {
        id: true,
        verificationGraceDeadlineAt: true,
        verificationWaivedAt: true,
        category: { select: { requiresVerification: true, gracePeriodHours: true } },
      },
    });
    if (!business) throw new ConflictException('Business is required');

    // An admin's waiver lifts the requirement: skipping activates the business.
    const requiresVerification =
      business.category?.requiresVerification === true && !business.verificationWaivedAt;
    const gracePeriodHours = business.category?.gracePeriodHours ?? null;
    const deadline = business.verificationGraceDeadlineAt ?? null;
    const graceExpired = !deadline || deadline.getTime() <= Date.now();

    if (requiresVerification && graceExpired) {
      throw new ConflictException(
        'Cannot skip verification: verification is required and grace period is expired or not provided',
      );
    }

    const shouldActivate = !requiresVerification || gracePeriodHours !== null;

    if (shouldActivate) {
      await tx.business.update({
        where: { id: business.id },
        data: { status: BusinessStatus.ACTIVE },
      });
    }

    await this.launchProgramService.activateBusinessIfNeeded(tx, business.id);
    await tx.user.update({ where: { id: user.id }, data: { onboardingStep: null } });
  }

  private async handleBusinessVerificationSubmit(
    tx: Prisma.TransactionClient,
    user: LoadedUser,
    payload: any,
  ) {
    if (user.role !== UserRole.BUSINESS_OWNER) {
      throw new ForbiddenException('Only BUSINESS_OWNER can submit verification');
    }

    const dto = await this.validatePayload(BusinessVerificationSubmitPayloadDto, payload);

    const business = await tx.business.findUnique({
      where: { ownerUserId: user.id },
      select: {
        id: true,
        status: true,
        verificationWaivedAt: true,
        category: { select: { requiresVerification: true, gracePeriodHours: true } },
      },
    });

    if (!business) throw new ConflictException('Business is required before verification submit');

    // Documents sent after an admin's waiver are for the badge; the business does not wait on them.
    const requiresVerification =
      business.category?.requiresVerification === true && !business.verificationWaivedAt;
    const gracePeriodHours = business.category?.gracePeriodHours ?? null;

    const file = await tx.file.findUnique({
      where: { id: dto.verificationFileId },
      select: { id: true, businessId: true, type: true },
    });

    if (!file) throw new BadRequestException('Verification file not found');
    if (file.businessId !== business.id) throw new ForbiddenException('Verification file чужой');
    if (file.type !== FileType.BUSINESS_VERIFICATION_DOCUMENT) {
      throw new BadRequestException('File is not a BUSINESS_VERIFICATION_DOCUMENT');
    }

    const locked = await tx.businessVerification.findFirst({
      where: {
        businessId: business.id,
        status: {
          in: [
            BusinessVerificationStatus.PENDING,
            BusinessVerificationStatus.APPROVED,
            BusinessVerificationStatus.RESUBMISSION,
          ],
        },
      },
      select: { id: true, status: true },
    });

    if (locked) {
      throw new ConflictException(
        `Verification is locked (${locked.status}). Cannot submit a new verification.`,
      );
    }

    await tx.businessVerification.create({
      data: {
        businessId: business.id,
        status: BusinessVerificationStatus.PENDING,
        verificationFileId: file.id,
        submittedAt: new Date(),
      },
    });

    const shouldBePending = requiresVerification && gracePeriodHours === null;

    await tx.business.update({
      where: { id: business.id },
      data: { status: shouldBePending ? BusinessStatus.PENDING : BusinessStatus.ACTIVE },
    });

    if (!shouldBePending) {
      await this.launchProgramService.activateBusinessIfNeeded(tx, business.id);
    }

    const newOnboardingStep = shouldBePending ? 4 : null;
    await tx.user.update({ where: { id: user.id }, data: { onboardingStep: newOnboardingStep } });
  }

  // Helpers

  private async loadUser(firebaseUid: string): Promise<LoadedUser> {
    const user = await this.prisma.user.findUnique({
      where: { authExternalId: firebaseUid },
      include: {
        address: { select: { id: true } },
        business: {
          select: {
            id: true,
            address: { select: { id: true } },
            logoId: true,
            status: true,
            verificationGraceDeadlineAt: true,
            verificationWaivedAt: true,
            category: { select: { id: true, requiresVerification: true } },
          },
        },
      },
    });

    if (!user) throw new BadRequestException('User is not synced. Call /auth/sync first');
    return user;
  }

  private normalizePayload(payload: any): any {
    if (payload === undefined || payload === null) return {};
    if (typeof payload === 'string') {
      try {
        return JSON.parse(payload);
      } catch {
        return payload;
      }
    }
    return payload;
  }

  private async validatePayload<T extends object>(cls: new () => T, payload: any): Promise<T> {
    const instance = plainToInstance(cls, payload ?? {});
    const errors = await validate(instance as any, { whitelist: true, forbidNonWhitelisted: true });

    if (errors.length) {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'Invalid payload',
        details: errors.map((e) => ({
          property: e.property,
          constraints: e.constraints,
        })),
      });
    }

    return instance;
  }
}
