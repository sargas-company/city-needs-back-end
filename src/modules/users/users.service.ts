import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FileType, User } from '@prisma/client';
import convert from 'heic-convert';
import sharp from 'sharp';
import { PrismaService } from 'src/prisma/prisma.service';
import { StorageService } from 'src/storage/storage.service';
import Stripe from 'stripe';

import { UpdateMeDto } from './dto/update-me.dto';

import type { auth } from 'firebase-admin';

const AUTH_TIME_WINDOW_SECONDS = 5 * 60;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly stripe: Stripe,
  ) {}

  async updateAvatar(user: User, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('Avatar file is required');
    }

    const allowedMimeTypes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
    ]);
    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Invalid avatar file type');
    }

    // Load current avatar before anything else
    const userWithAvatar = await this.prisma.user.findUnique({
      where: { id: user.id },
      include: { avatar: true },
    });

    if (!userWithAvatar) {
      throw new NotFoundException('User not found');
    }

    const oldAvatarId = userWithAvatar.avatar?.id ?? null;
    const oldAvatarStorageKey = userWithAvatar.avatar?.storageKey ?? null;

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
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .toBuffer()
      .catch(() => {
        throw new BadRequestException(
          'Unable to process image. Please use JPEG, PNG, WebP, HEIC, or HEIF format.',
        );
      });

    // Upload new avatar to S3 as WebP
    const storageKey = `public/users/${user.id}/avatar/${randomUUID()}.webp`;

    const uploaded = await this.storage.uploadPublic({
      storageKey,
      contentType: 'image/webp',
      body: webpBuffer,
    });

    try {
      // Replace avatar in DB (transaction)
      const newFile = await this.prisma.$transaction(async (tx) => {
        if (oldAvatarId) {
          await tx.file.delete({
            where: { id: oldAvatarId },
          });
        }

        const createdFile = await tx.file.create({
          data: {
            url: uploaded.publicUrl,
            storageKey: uploaded.storageKey,
            type: FileType.AVATAR,
            mimeType: 'image/webp',
            sizeBytes: webpBuffer.length,
            originalName: file.originalname,
            userId: user.id,
          },
        });

        return createdFile;
      });

      // delete old avatar from S3 (AFTER DB commit)
      if (oldAvatarStorageKey) {
        this.storage
          .deleteObject(oldAvatarStorageKey)
          .catch((e) =>
            this.logger.warn(
              `Failed to delete old avatar from S3: ${oldAvatarStorageKey} ${String(e)}`,
            ),
          );
      }

      return {
        id: newFile.id,
        url: uploaded.publicUrl,
      };
    } catch (err) {
      // Rollback uploaded file if DB failed
      await this.storage.deleteObject(uploaded.storageKey).catch(() => undefined);
      throw err;
    }
  }

  async updateMe(user: User, firebaseUser: auth.DecodedIdToken, dto: UpdateMeDto) {
    const { username, email, phone, password } = dto;

    const hasAnyField =
      username !== undefined ||
      email !== undefined ||
      phone !== undefined ||
      password !== undefined;

    if (!hasAnyField) {
      return this.prisma.user.findUnique({ where: { id: user.id } });
    }

    // 🔐 auth_time check (ONLY if sensitive fields)
    if (email || password) {
      const authTime = firebaseUser.auth_time;
      const now = Math.floor(Date.now() / 1000);

      if (!authTime || now - authTime > AUTH_TIME_WINDOW_SECONDS) {
        throw new ForbiddenException('Recent authentication required to change email or password');
      }
    }

    if (email && email !== user.email) {
      const emailOwner = await this.prisma.user.findUnique({
        where: { email },
      });

      if (emailOwner && emailOwner.id !== user.id) {
        throw new ConflictException('Email already in use');
      }
    }

    // An empty value means "no phone" and must be stored as null, never as '': the column is
    // unique, so a second user clearing their number would hit a raw P2002 and get a 500.
    const normalizedPhone = phone === undefined ? undefined : phone.trim() || null;

    if (normalizedPhone && normalizedPhone !== user.phone) {
      const phoneOwner = await this.prisma.user.findUnique({
        where: { phone: normalizedPhone },
      });

      if (phoneOwner && phoneOwner.id !== user.id) {
        throw new ConflictException('Phone already in use');
      }
    }

    try {
      if (email && email !== user.email) {
        await this.firebaseUpdateEmail(firebaseUser.uid, email);
      }

      if (password) {
        await this.firebaseUpdatePassword(firebaseUser.uid, password);
      }
    } catch (e) {
      this.logger.warn(`Firebase update failed: ${String(e)}`);
      throw new BadRequestException('Failed to update authentication credentials');
    }

    const updateData: any = {};

    if (username !== undefined && username !== null) {
      updateData.username = username;
    }

    if (email !== undefined && email !== null) {
      updateData.email = email;
    }

    if (normalizedPhone !== undefined) {
      updateData.phone = normalizedPhone;
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: updateData,
    });

    return updated;
  }

  async deleteMe(userId: string, firebaseUser: auth.DecodedIdToken): Promise<void> {
    // ── 0. Require recent authentication ──
    const authTime = firebaseUser.auth_time;
    const now = Math.floor(Date.now() / 1000);

    if (!authTime || now - authTime > AUTH_TIME_WINDOW_SECONDS) {
      throw new ForbiddenException('Recent authentication required to delete account');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        business: {
          include: {
            billingCustomer: true,
            billingSubscriptions: {
              where: {
                status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID'] },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // ── 1. Cancel active Stripe subscriptions ──
    const business = user.business;
    if (business) {
      for (const sub of business.billingSubscriptions) {
        try {
          await this.stripe.subscriptions.cancel(sub.stripeSubscriptionId, { prorate: true });
          this.logger.log(`Cancelled Stripe subscription ${sub.stripeSubscriptionId}`);
        } catch (e) {
          this.logger.error(
            `Failed to cancel Stripe subscription ${sub.stripeSubscriptionId}: ${String(e)}`,
          );
          throw new BadRequestException(
            'Failed to cancel active subscription. Please try again later.',
          );
        }
      }

      // ── 2. Delete Stripe customer ──
      if (business.billingCustomer) {
        try {
          await this.stripe.customers.del(business.billingCustomer.stripeCustomerId);
          this.logger.log(`Deleted Stripe customer ${business.billingCustomer.stripeCustomerId}`);
        } catch (e) {
          this.logger.error(
            `Failed to delete Stripe customer ${business.billingCustomer.stripeCustomerId}: ${String(e)}`,
          );
          throw new BadRequestException(
            'Failed to delete billing account. Please try again later.',
          );
        }
      }
    }

    // ── 3. Delete Firebase user ──
    try {
      await this.firebaseDeleteUser(user.authExternalId);
      this.logger.log(`Deleted Firebase user ${user.authExternalId}`);
    } catch (e) {
      this.logger.error(`Failed to delete Firebase user ${user.authExternalId}: ${String(e)}`);
      throw new BadRequestException(
        'Failed to delete authentication account. Please try again later.',
      );
    }

    // ── 4. Delete user from DB (cascade handles all relations) ──
    await this.prisma.user.delete({ where: { id: userId } });

    this.logger.log(`Deleted user ${userId} from database`);

    // ── 5. Clean up S3 directories (fire-and-forget) ──
    const prefixes = [`public/users/${userId}/`];
    if (business) {
      prefixes.push(`public/business/${business.id}/`);
      prefixes.push(`private/business/${business.id}/`);
    }

    for (const prefix of prefixes) {
      this.storage
        .deleteByPrefix(prefix)
        .catch((e) => this.logger.warn(`Failed to delete S3 prefix: ${prefix} ${String(e)}`));
    }
  }

  private async firebaseDeleteUser(uid: string) {
    const admin = await import('firebase-admin');
    await admin.auth().deleteUser(uid);
  }

  private async firebaseUpdateEmail(uid: string, email: string) {
    const admin = await import('firebase-admin');
    await admin.auth().updateUser(uid, { email });
  }

  private async firebaseUpdatePassword(uid: string, password: string) {
    const admin = await import('firebase-admin');
    await admin.auth().updateUser(uid, { password });
  }
}
