// src/modules/business/business.service.ts
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { unlink } from 'fs/promises';
import { promisify } from 'util';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Business,
  BusinessStatus,
  BusinessVerificationStatus,
  BusinessVideoVerificationStatus,
  FileType,
  Prisma,
  ServiceAreaType,
  User,
  VideoProcessingStatus,
} from '@prisma/client';
import convert from 'heic-convert';
import sharp from 'sharp';
import { BusinessHoursService } from 'src/modules/business-hours/business-hours.service';
import { BusinessCategorySelection } from 'src/modules/categories/business-category-selection';
import { REALTORS_CATEGORY_SLUG } from 'src/modules/categories/categories.constants';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { MAX_BUSINESS_VIDEO_DURATION_SECONDS } from 'src/modules/video-processing/ffmpeg.utils';
import { VideoProcessingService } from 'src/modules/video-processing/video-processing.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { StorageService } from 'src/storage/storage.service';

const execFileAsync = promisify(execFile);

import { LONG_DISTANCE_THRESHOLD_KM } from './business.constants';
import {
  BusinessCategoryChange,
  changeBusinessCategories,
  resolveRequestedCategories,
} from './change-business-categories';
import { BusinessProfileDto } from './dto/business-profile.dto';
import { BusinessPublicResponseDto } from './dto/business-public-response.dto';
import { SubmitVerificationDto } from './dto/submit-verification.dto';
import { UpdateBusinessProfileDto } from './dto/update-business-profile.dto';
import { appendServiceAreaSnapshot } from './service-area-history';

@Injectable()
export class BusinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businessHoursService: BusinessHoursService,
    private readonly storageService: StorageService,
    private readonly videoProcessing: VideoProcessingService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getBusinessOrThrow(user: User): Promise<Business> {
    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: user.id },
    });

    if (!business) {
      throw new ForbiddenException('Business not found for current user');
    }

    return business;
  }

  async updateLogo(user: User, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const allowedMimeTypes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
    ]);
    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Invalid logo file type');
    }

    const business = await this.getBusinessOrThrow(user);

    // Load current logo before anything else
    const businessWithLogo = await this.prisma.business.findUnique({
      where: { id: business.id },
      select: {
        logoId: true,
        logo: { select: { id: true, storageKey: true } },
      },
    });

    if (!businessWithLogo) {
      throw new NotFoundException('Business not found');
    }

    const oldLogoId = businessWithLogo.logo?.id ?? null;
    const oldLogoStorageKey = businessWithLogo.logo?.storageKey ?? null;

    // Prepare buffer for processing
    let processBuffer = file.buffer;

    // Convert HEIC/HEIF to JPEG first (sharp doesn't support them natively)
    if (file.mimetype === 'image/heic' || file.mimetype === 'image/heif') {
      try {
        const jpegBuffer = await convert({
          buffer: file.buffer as unknown as ArrayBufferLike,
          format: 'JPEG',
          quality: 1,
        });
        processBuffer = Buffer.from(jpegBuffer);
      } catch {
        // heic-convert failed, will attempt to process with sharp directly
        void 0;
      }
    }

    // Convert image to WebP for universal browser support
    const webpBuffer = await sharp(processBuffer)
      .webp({ quality: 85 })
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .toBuffer()
      .catch(() => {
        throw new BadRequestException(
          'Unable to process image. Please use JPEG, PNG, WebP, HEIC, or HEIF format.',
        );
      });

    // Upload new logo to S3 as WebP
    const storageKey = `public/business/${business.id}/logo/${randomUUID()}.webp`;

    const uploaded = await this.storageService.uploadPublic({
      storageKey,
      contentType: 'image/webp',
      body: webpBuffer,
    });

    try {
      // Replace logo in DB (transaction)
      const newFile = await this.prisma.$transaction(async (tx) => {
        const createdFile = await tx.file.create({
          data: {
            url: uploaded.publicUrl,
            storageKey: uploaded.storageKey,
            type: FileType.BUSINESS_LOGO,
            mimeType: 'image/webp',
            sizeBytes: webpBuffer.length,
            originalName: file.originalname,
            businessId: null,
          },
        });

        await tx.business.update({
          where: { id: business.id },
          data: { logoId: createdFile.id },
        });

        if (oldLogoId) {
          await tx.file.delete({
            where: { id: oldLogoId },
          });
        }

        return createdFile;
      });

      // delete old logo from S3 (AFTER DB commit)
      if (oldLogoStorageKey) {
        this.storageService.deleteObject(oldLogoStorageKey).catch(() => undefined);
      }

      return {
        id: newFile.id,
        url: uploaded.publicUrl,
      };
    } catch (err) {
      // Rollback uploaded file if DB failed
      await this.storageService.deleteObject(uploaded.storageKey).catch(() => undefined);
      throw err;
    }
  }

  async getMyPhotos(user: User) {
    const business = await this.getBusinessOrThrow(user);

    const photos = await this.prisma.file.findMany({
      where: { businessId: business.id, type: FileType.BUSINESS_PHOTO },
      select: { id: true, url: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });

    return { photos };
  }

  async addPhoto(user: User, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const allowedMimeTypes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
    ]);
    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Invalid photo file type');
    }

    const business = await this.getBusinessOrThrow(user);

    const photoCount = await this.prisma.file.count({
      where: { businessId: business.id, type: FileType.BUSINESS_PHOTO },
    });

    if (photoCount >= 15) {
      throw new BadRequestException('Max 15 photos allowed');
    }

    let processBuffer = file.buffer;

    if (file.mimetype === 'image/heic' || file.mimetype === 'image/heif') {
      try {
        const jpegBuffer = await convert({
          buffer: file.buffer as unknown as ArrayBufferLike,
          format: 'JPEG',
          quality: 1,
        });
        processBuffer = Buffer.from(jpegBuffer);
      } catch {
        void 0;
      }
    }

    const webpBuffer = await sharp(processBuffer)
      .webp({ quality: 85 })
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .toBuffer()
      .catch(() => {
        throw new BadRequestException(
          'Unable to process image. Please use JPEG, PNG, WebP, HEIC, or HEIF format.',
        );
      });

    const storageKey = `public/business/${business.id}/photos/${randomUUID()}.webp`;

    const uploaded = await this.storageService.uploadPublic({
      storageKey,
      contentType: 'image/webp',
      body: webpBuffer,
    });

    try {
      const newFile = await this.prisma.file.create({
        data: {
          url: uploaded.publicUrl,
          storageKey: uploaded.storageKey,
          type: FileType.BUSINESS_PHOTO,
          mimeType: 'image/webp',
          sizeBytes: webpBuffer.length,
          originalName: file.originalname,
          businessId: business.id,
        },
      });

      return { id: newFile.id, url: uploaded.publicUrl };
    } catch (err) {
      await this.storageService.deleteObject(uploaded.storageKey).catch(() => undefined);
      throw err;
    }
  }

  async deletePhoto(user: User, fileId: string) {
    const business = await this.getBusinessOrThrow(user);

    const photo = await this.prisma.file.findUnique({
      where: { id: fileId },
      select: { id: true, businessId: true, type: true, storageKey: true },
    });

    if (!photo || photo.businessId !== business.id || photo.type !== FileType.BUSINESS_PHOTO) {
      throw new NotFoundException('Photo not found');
    }

    const photoCount = await this.prisma.file.count({
      where: { businessId: business.id, type: FileType.BUSINESS_PHOTO },
    });

    if (photoCount <= 1) {
      throw new BadRequestException('Cannot delete the last photo');
    }

    await this.prisma.file.delete({ where: { id: fileId } });

    if (photo.storageKey) {
      this.storageService.deleteObject(photo.storageKey).catch(() => undefined);
    }

    return { deleted: true };
  }

  async getMyVideo(user: User) {
    const business = await this.getBusinessOrThrow(user);

    const video = await this.prisma.businessVideo.findUnique({
      where: { businessId: business.id },
      select: {
        id: true,
        processingStatus: true,
        status: true,
        processedUrl: true,
        thumbnailUrl: true,
        durationSeconds: true,
        width: true,
        height: true,
        rejectionReason: true,
        resubmissionReason: true,
        submittedAt: true,
        reviewedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return { video };
  }

  async uploadVideo(user: User, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const allowedMimeTypes = new Set(['video/mp4', 'video/quicktime']);
    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Invalid video file type. Allowed: mp4, mov');
    }

    if (file.size > 100 * 1024 * 1024) {
      throw new BadRequestException('Max video file size is 100MB');
    }

    await this.validateVideoDuration(file.path);

    const business = await this.getBusinessOrThrow(user);

    const existingVideo = await this.prisma.businessVideo.findUnique({
      where: { businessId: business.id },
      select: { processingStatus: true },
    });

    if (
      existingVideo &&
      existingVideo.processingStatus !== VideoProcessingStatus.READY &&
      existingVideo.processingStatus !== VideoProcessingStatus.FAILED
    ) {
      throw new ConflictException('Current video is still being processed. Please wait.');
    }

    const ext = file.mimetype === 'video/quicktime' ? 'mov' : 'mp4';
    const storageKey = `public/business/${business.id}/videos/${randomUUID()}.${ext}`;

    const uploaded = await this.storageService
      .uploadPublic({
        storageKey,
        contentType: file.mimetype,
        body: createReadStream(file.path),
      })
      .finally(() => unlink(file.path).catch(() => undefined));

    const oldS3Keys: string[] = [];
    let createdVideoId: string;

    try {
      await this.prisma.$transaction(async (tx) => {
        const oldVideo = await tx.businessVideo.findUnique({
          where: { businessId: business.id },
          include: { videoFile: { select: { id: true, storageKey: true } } },
        });

        if (oldVideo) {
          if (oldVideo.processedUrl) {
            const key = this.extractStorageKey(oldVideo.processedUrl);
            if (key) oldS3Keys.push(key);
          }
          if (oldVideo.thumbnailUrl) {
            const key = this.extractStorageKey(oldVideo.thumbnailUrl);
            if (key) oldS3Keys.push(key);
          }
          if (oldVideo.videoFile.storageKey) {
            oldS3Keys.push(oldVideo.videoFile.storageKey);
          }

          await tx.businessVideo.delete({ where: { id: oldVideo.id } });
          await tx.file.delete({ where: { id: oldVideo.videoFile.id } });
        }

        const newFile = await tx.file.create({
          data: {
            url: uploaded.publicUrl,
            storageKey: uploaded.storageKey,
            type: FileType.BUSINESS_VIDEO,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            originalName: file.originalname,
            businessId: business.id,
          },
        });

        const newVideo = await tx.businessVideo.create({
          data: {
            businessId: business.id,
            videoFileId: newFile.id,
            processingStatus: VideoProcessingStatus.UPLOADED,
          },
        });

        createdVideoId = newVideo.id;
      });

      if (oldS3Keys.length > 0) {
        Promise.allSettled(
          oldS3Keys.map((k) => this.storageService.deleteObject(k).catch(() => undefined)),
        ).catch(() => undefined);
      }

      this.videoProcessing.enqueue(createdVideoId!).catch(() => undefined);

      return { id: createdVideoId!, processingStatus: VideoProcessingStatus.UPLOADED };
    } catch (err) {
      await this.storageService.deleteObject(uploaded.storageKey).catch(() => undefined);
      throw err;
    }
  }

  async deleteMyVideo(user: User) {
    const business = await this.getBusinessOrThrow(user);

    const video = await this.prisma.businessVideo.findUnique({
      where: { businessId: business.id },
      include: { videoFile: { select: { id: true, storageKey: true } } },
    });

    if (!video) {
      throw new NotFoundException('Video not found');
    }

    const s3Keys: string[] = [];
    if (video.videoFile.storageKey) s3Keys.push(video.videoFile.storageKey);
    if (video.processedUrl) {
      const key = this.extractStorageKey(video.processedUrl);
      if (key) s3Keys.push(key);
    }
    if (video.thumbnailUrl) {
      const key = this.extractStorageKey(video.thumbnailUrl);
      if (key) s3Keys.push(key);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.businessVideo.delete({ where: { id: video.id } });
      await tx.file.delete({ where: { id: video.videoFile.id } });
    });

    Promise.allSettled(
      s3Keys.map((k) => this.storageService.deleteObject(k).catch(() => undefined)),
    ).catch(() => undefined);

    return { deleted: true };
  }

  private async validateVideoDuration(filePath: string): Promise<void> {
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        filePath,
      ]);

      const data = JSON.parse(stdout) as { format?: { duration?: string } };
      const duration = Number(data.format?.duration);

      if (!Number.isFinite(duration) || duration <= 0) {
        throw new BadRequestException('Unable to read video duration. File may be corrupted.');
      }

      if (duration > MAX_BUSINESS_VIDEO_DURATION_SECONDS) {
        throw new BadRequestException(
          `Video duration ${Math.round(duration)}s exceeds max ${MAX_BUSINESS_VIDEO_DURATION_SECONDS}s`,
        );
      }
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Unable to read video file. Ensure it is a valid video.');
    }
  }

  private extractStorageKey(publicUrl: string): string | null {
    const idx = publicUrl.indexOf('public/');
    if (idx === -1) return null;
    return decodeURI(publicUrl.slice(idx));
  }

  async updateProfile(user: User, dto: UpdateBusinessProfileDto): Promise<BusinessProfileDto> {
    if (!dto || Object.keys(dto).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    const business = await this.getBusinessOrThrow(user);

    const {
      name,
      phone,
      description,
      serviceOnSite,
      serviceInStudio,
      price,
      bookingMode,
      serviceAreaType,
      serviceRadiusKm,
      acceptsLongDistance,
      businessHours,
      categoryId,
      additionalCategoryIds,
    } = dto;

    const categoryChangeRequested = categoryId !== undefined || additionalCategoryIds !== undefined;

    // With a category change the rule is checked against the new category, inside the
    // transaction below.
    if (price === null && !categoryChangeRequested) {
      const category = await this.prisma.category.findUnique({
        where: { id: business.categoryId },
        select: { slug: true },
      });
      if (category?.slug !== REALTORS_CATEGORY_SLUG) {
        throw new BadRequestException('Price is required');
      }
    }

    // Validate the resulting state, not the incoming fields: turning the flag off
    // in a separate request must not leave a 800 km radius behind.
    const effectiveAreaType = serviceAreaType ?? business.serviceAreaType;
    const effectiveRadiusKm = serviceRadiusKm ?? business.serviceRadiusKm;
    const effectiveLongDistance = acceptsLongDistance ?? business.acceptsLongDistance;

    if (
      effectiveAreaType === ServiceAreaType.RADIUS &&
      effectiveRadiusKm > LONG_DISTANCE_THRESHOLD_KM &&
      !effectiveLongDistance
    ) {
      throw new BadRequestException(
        `Enable long-distance opportunities to set a radius above ${LONG_DISTANCE_THRESHOLD_KM} km`,
      );
    }

    // Only a real move is worth a history row: otherwise every rename would append one and the
    // report would page through noise to find the two rows that matter.
    const serviceAreaChanged =
      effectiveAreaType !== business.serviceAreaType ||
      effectiveRadiusKm !== business.serviceRadiusKm;

    // Widening only. Shrinking needs no dispatch — needs that fall out of reach are re-checked
    // on read by `resolveNeedAvailability`, so nothing has to be sent or cleaned up for them.
    // Leaving RADIUS for REMOTE counts as widening whatever happens to the radius: REMOTE is
    // unbounded. The reverse does not, and neither does REMOTE staying REMOTE.
    const serviceAreaWidened =
      business.serviceAreaType === ServiceAreaType.RADIUS &&
      (effectiveAreaType === ServiceAreaType.REMOTE ||
        effectiveRadiusKm > business.serviceRadiusKm);

    const updateData: Prisma.BusinessUpdateInput = {};

    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;
    if (description !== undefined) updateData.description = description;
    if (serviceOnSite !== undefined) updateData.serviceOnSite = serviceOnSite;
    if (serviceInStudio !== undefined) updateData.serviceInStudio = serviceInStudio;
    if (price !== undefined) updateData.price = price;
    // Only affects bookings created from now on — pending ones still need manual approval.
    if (bookingMode !== undefined) updateData.bookingMode = bookingMode;
    if (serviceAreaType !== undefined) updateData.serviceAreaType = serviceAreaType;
    // Switching to REMOTE keeps the radius: matching ignores it, and switching
    // back must not lose the value the owner picked.
    if (serviceRadiusKm !== undefined) updateData.serviceRadiusKm = serviceRadiusKm;
    if (acceptsLongDistance !== undefined) updateData.acceptsLongDistance = acceptsLongDistance;

    // Stamped here rather than left to default inside the snapshot helper, because two things
    // have to agree on it: the history row this change writes, and the backfill job, which uses
    // it as the cut-off between "history that predates this change" and the change itself.
    const changedAt = new Date();

    const { updated, categoryChange } = await this.prisma.$transaction(async (tx) => {
      let categoryChange: BusinessCategoryChange | null = null;
      if (categoryChangeRequested) {
        categoryChange = await changeBusinessCategories(
          tx,
          business,
          categoryId ?? business.categoryId,
          additionalCategoryIds,
        );

        // Leaving Realtors without sending a price would leave a priced category unpriced.
        // Throwing here rolls the category change back with everything else.
        const effectivePrice = price !== undefined ? price : business.price;
        if (
          effectivePrice === null &&
          (price === null || categoryChange.changed) &&
          categoryChange.primary.slug !== REALTORS_CATEGORY_SLUG
        ) {
          throw new BadRequestException('Price is required');
        }
      }

      const updatedBusiness = await tx.business.update({
        where: { id: business.id },
        data: updateData,
      });

      if (serviceAreaChanged) {
        // In the same transaction as the update it describes: a snapshot that lands without the
        // change, or a change without its snapshot, is worse than either alone -- the report
        // would attribute needs to an area that never applied.
        const location = await tx.location.findUnique({
          where: { businessId: business.id },
          select: { lat: true, lng: true },
        });

        await appendServiceAreaSnapshot(tx, {
          businessId: business.id,
          serviceAreaType: updatedBusiness.serviceAreaType,
          serviceRadiusKm: updatedBusiness.serviceRadiusKm,
          lat: location?.lat ?? null,
          lng: location?.lng ?? null,
          validFrom: changedAt,
        });
      }

      if (businessHours) {
        await this.businessHoursService.setBusinessHoursTx(tx, business.id, businessHours);
      }

      return { updated: updatedBusiness, categoryChange };
    });

    // After the transaction, never inside it: the queue has no part in the database
    // transaction, and a job enqueued from a transaction that then rolls back would dispatch on
    // an area the business does not have. The call swallows its own errors, so a queue outage
    // costs the backfill, not the profile update.
    if (serviceAreaWidened) {
      await this.notificationsService.sendServiceAreaExpandedNotification({
        businessId: business.id,
        changedAt,
      });
    }

    // The business name is one of the fields related-service terms match on. Same after-commit
    // rule as the backfill above; rematched inside the request, so the owner's marketplace feed
    // already reflects the new name when they refetch it.
    // A category change moves the business into other needs' reach just like a rename does,
    // and unlike a rename it brings in needs of its own categories -- those are news too.
    const nameChanged = name !== undefined && name !== business.name;
    const categoriesChanged = categoryChange?.changed === true;
    if (nameChanged || categoriesChanged) {
      await this.notificationsService.rematchBusinessNow(business.id, {
        notifyNewMatches: true,
        notifyCategoryMatches: categoriesChanged,
      });
    }

    const linkedCategoryIds = categoryChange
      ? categoryChange.categoryIds
      : (
          await this.prisma.businessCategory.findMany({
            where: { businessId: business.id },
            select: { categoryId: true },
          })
        ).map((row) => row.categoryId);

    return {
      id: updated.id,
      name: updated.name,
      phone: updated.phone,
      price: updated.price,
      description: updated.description,
      categoryId: updated.categoryId,
      additionalCategoryIds: linkedCategoryIds.filter((id) => id !== updated.categoryId),
      serviceOnSite: updated.serviceOnSite,
      serviceInStudio: updated.serviceInStudio,
      bookingMode: updated.bookingMode,
      serviceAreaType: updated.serviceAreaType,
      serviceRadiusKm: updated.serviceRadiusKm,
      acceptsLongDistance: updated.acceptsLongDistance,
    };
  }

  async getActiveBusinessById(businessId: string): Promise<BusinessPublicResponseDto> {
    const business = await this.prisma.business.findFirst({
      where: {
        id: businessId,
        status: BusinessStatus.ACTIVE,
      },
      select: {
        id: true,
        name: true,
        description: true,
        phone: true,
        email: true,
        price: true,
        serviceOnSite: true,
        serviceInStudio: true,
        ratingAvg: true,
        ratingCount: true,
        timeZone: true,
        status: true,
        bookingMode: true,
        createdAt: true,

        verifications: {
          where: { status: BusinessVerificationStatus.APPROVED },
          select: { id: true },
          take: 1,
        },

        address: {
          select: {
            countryCode: true,
            city: true,
            state: true,
            addressLine1: true,
            addressLine2: true,
            zip: true,
          },
        },

        category: {
          select: {
            id: true,
            title: true,
            slug: true,
          },
        },

        businessCategories: {
          select: { category: { select: { id: true, title: true, slug: true } } },
        },

        logo: {
          select: {
            id: true,
            url: true,
            type: true,
          },
        },

        businessHours: {
          orderBy: { weekday: 'asc' },
          select: {
            weekday: true,
            startTime: true,
            endTime: true,
            isClosed: true,
            is24h: true,
          },
        },

        files: {
          where: {
            type: FileType.BUSINESS_PHOTO,
          },
          select: {
            id: true,
            url: true,
            type: true,
          },
        },

        businessVideo: {
          select: {
            id: true,
            processingStatus: true,
            status: true,
            processedUrl: true,
            thumbnailUrl: true,
            durationSeconds: true,
            width: true,
            height: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found or not active');
    }

    return {
      id: business.id,
      name: business.name,
      description: business.description,
      phone: business.phone,
      email: business.email,
      price: business.price,
      serviceOnSite: business.serviceOnSite,
      serviceInStudio: business.serviceInStudio,
      ratingAvg: business.ratingAvg,
      ratingCount: business.ratingCount,
      timeZone: business.timeZone,
      status: business.status,
      bookingMode: business.bookingMode,
      createdAt: business.createdAt,
      isVerified: business.verifications.length > 0,

      address: business.address
        ? {
            countryCode: business.address.countryCode,
            city: business.address.city,
            state: business.address.state,
            addressLine1: business.address.addressLine1,
            addressLine2: business.address.addressLine2,
            zip: business.address.zip,
          }
        : null,

      category: {
        id: business.category.id,
        title: business.category.title,
        slug: business.category.slug,
      },

      // Same shape as on the business card: the main category is not repeated, the rest go by title.
      additionalCategories: business.businessCategories
        .map((link) => link.category)
        .filter((category) => category.id !== business.category.id)
        .sort((a, b) => a.title.localeCompare(b.title)),

      logo: business.logo
        ? {
            id: business.logo.id,
            url: business.logo.url,
            type: business.logo.type,
          }
        : null,

      businessHours: business.businessHours.map((h) => ({
        weekday: h.weekday,
        startTime: h.startTime ? h.startTime.toISOString() : null,
        endTime: h.endTime ? h.endTime.toISOString() : null,
        isClosed: h.isClosed,
        is24h: h.is24h,
      })),

      photos: business.files.map((file) => ({
        id: file.id,
        url: file.url,
        type: file.type,
      })),

      video:
        business.businessVideo &&
        business.businessVideo.processingStatus === VideoProcessingStatus.READY &&
        business.businessVideo.status === BusinessVideoVerificationStatus.APPROVED
          ? {
              id: business.businessVideo.id,
              processedUrl: business.businessVideo.processedUrl,
              thumbnailUrl: business.businessVideo.thumbnailUrl,
              durationSeconds: business.businessVideo.durationSeconds,
              width: business.businessVideo.width,
              height: business.businessVideo.height,
              createdAt: business.businessVideo.createdAt,
              updatedAt: business.businessVideo.updatedAt,
            }
          : null,
    };
  }

  /**
   * Sends documents for review. With `requestedCategoryId` it is also the owner's way into a
   * category that requires verification: the profile edit refuses that move without an approved
   * verification, so the move is stored on the request and applied when an admin approves it.
   */
  async submitVerification(user: User, dto: SubmitVerificationDto) {
    const { verificationFileId, requestedCategoryId, requestedAdditionalCategoryIds } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Get business for current user
      const business = await tx.business.findUnique({
        where: { ownerUserId: user.id },
        select: { id: true, categoryId: true, price: true },
      });

      if (!business) {
        throw new ForbiddenException('Business not found for current user');
      }

      // 2. Check that there's no active verification (PENDING, APPROVED)
      const locked = await tx.businessVerification.findFirst({
        where: {
          businessId: business.id,
          status: {
            in: [BusinessVerificationStatus.PENDING, BusinessVerificationStatus.APPROVED],
          },
        },
        select: { id: true, status: true },
      });

      if (locked) {
        throw new ConflictException(
          `Verification is locked (${locked.status}). Cannot submit a new verification.`,
        );
      }

      // 3. Check if any verification exists
      const anyVerification = await tx.businessVerification.findFirst({
        where: { businessId: business.id },
        select: { id: true, status: true },
        orderBy: { createdAt: 'desc' },
      });

      // Allow submission if:
      // - No verifications exist (first-time verification for optional categories or grace period)
      // - Previous verification is RESUBMISSION or REJECTED
      const canSubmit =
        !anyVerification ||
        anyVerification.status === BusinessVerificationStatus.RESUBMISSION ||
        anyVerification.status === BusinessVerificationStatus.REJECTED;

      if (!canSubmit) {
        throw new ConflictException(
          `Cannot submit verification. Previous verification status: ${anyVerification?.status}. Only RESUBMISSION or REJECTED statuses allow new submissions.`,
        );
      }

      // 4. Validate the new verification file
      const file = await tx.file.findUnique({
        where: { id: verificationFileId },
        select: { id: true, businessId: true, type: true },
      });

      if (!file) {
        throw new BadRequestException('Verification file not found');
      }

      if (file.businessId !== business.id) {
        throw new ForbiddenException('Verification file does not belong to your business');
      }

      if (file.type !== FileType.BUSINESS_VERIFICATION_DOCUMENT) {
        throw new BadRequestException('File is not a BUSINESS_VERIFICATION_DOCUMENT');
      }

      // 5. Validate the category the owner wants these documents to open
      let requested: BusinessCategorySelection | null = null;
      if (requestedCategoryId !== undefined) {
        requested = await resolveRequestedCategories(
          tx,
          business,
          requestedCategoryId,
          requestedAdditionalCategoryIds,
        );
        if (requested.primary.id === business.categoryId) {
          throw new BadRequestException('The business is already in this category');
        }
        // Such a move needs no documents: the profile edit makes it directly.
        if (!requested.primary.requiresVerification) {
          throw new BadRequestException('This category does not require verification');
        }
      }

      // 6. Create NEW verification record with PENDING status
      const newVerification = await tx.businessVerification.create({
        data: {
          businessId: business.id,
          status: BusinessVerificationStatus.PENDING,
          verificationFileId: file.id,
          submittedAt: new Date(),
          requestedCategoryId: requested?.primary.id ?? null,
          requestedAdditionalCategoryIds: requested?.categoryIds.slice(1) ?? [],
        },
      });

      return {
        verificationId: newVerification.id,
        status: BusinessVerificationStatus.PENDING,
        requestedCategoryId: newVerification.requestedCategoryId,
        requestedAdditionalCategoryIds: newVerification.requestedAdditionalCategoryIds,
        message: 'Verification has been submitted successfully',
      };
    });
  }
}
