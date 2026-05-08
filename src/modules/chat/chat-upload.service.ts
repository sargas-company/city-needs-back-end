import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FileType, User } from '@prisma/client';
import convert from 'heic-convert';
import sharp from 'sharp';
import { PrismaService } from 'src/prisma/prisma.service';
import { StorageService } from 'src/storage/storage.service';

import {
  CHAT_ATTACHMENT_ALLOWED_EXTENSIONS,
  CHAT_ATTACHMENT_ALLOWED_MIME_TYPES,
  CHAT_ATTACHMENT_MAX_FILE_SIZE_BYTES,
  CHAT_ATTACHMENT_MAX_FILENAME_LENGTH,
  CHAT_FILE_MIME_TYPES,
  CHAT_IMAGE_MIME_TYPES,
  SUPPORTED_ATTACHMENT_EXTENSIONS_LABEL,
  SUPPORTED_ATTACHMENT_TYPES_LABEL,
} from './chat-upload.constants';

export type ChatAttachmentUploadResult = {
  fileId: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string | null;
  type: FileType;
};

// Types that can be deleted via DELETE /uploads/chat/:fileId
const DELETABLE_ATTACHMENT_TYPES = new Set<FileType>([FileType.CHAT_IMAGE, FileType.CHAT_FILE]);

@Injectable()
export class ChatUploadService {
  private readonly logger = new Logger(ChatUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async uploadAttachment(
    user: User,
    chatId: string,
    file: Express.Multer.File,
  ): Promise<ChatAttachmentUploadResult> {
    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId: user.id } },
    });

    if (!participant) {
      throw new ForbiddenException('You are not a participant of this chat');
    }

    this.validateFile(file);

    const isImage = this.isImageMimeType(file.mimetype);
    const isFile = this.isFileMimeType(file.mimetype);

    // Guard against impossible state: validateFile() should catch this,
    // but we don't want silent fallthrough if a new mime type is added
    // to the allowed set without a corresponding upload branch.
    if (!isImage && !isFile) {
      throw new BadRequestException('Unsupported attachment type');
    }

    if (isFile) {
      this.validateMagicBytes(file);
    }

    const logicalKey = this.buildStorageKey(chatId, file.originalname ?? '', isImage);
    // TODO: Future hardening may migrate chat attachments
    // from public URLs to signed/private delivery.
    const s3Key = `public/${logicalKey}`;

    let uploaded: { storageKey: string; publicUrl: string } | null = null;

    try {
      let body: Buffer;
      let contentType: string;
      let storedMimeType: string;
      let storedSizeBytes: number;

      if (isImage) {
        // Image uploads are normalized to WebP
        const processed = await this.processImage(file);
        body = processed.buffer;
        contentType = processed.mimeType;
        storedMimeType = processed.mimeType;
        storedSizeBytes = processed.sizeBytes;
      } else if (isFile) {
        // File uploads preserve original bytes and mime type
        body = file.buffer;
        contentType = file.mimetype;
        storedMimeType = file.mimetype;
        storedSizeBytes = file.size;
      } else {
        // Unreachable — the guard above ensures isImage || isFile
        throw new InternalServerErrorException('Unexpected attachment type');
      }

      uploaded = await this.storage.uploadPublic({
        storageKey: s3Key,
        contentType,
        body,
      });

      if (!uploaded) {
        throw new InternalServerErrorException('Upload failed unexpectedly');
      }

      const created = await this.prisma.file.create({
        data: {
          url: uploaded.publicUrl,
          storageKey: logicalKey,
          type: isImage ? FileType.CHAT_IMAGE : FileType.CHAT_FILE,
          mimeType: storedMimeType,
          sizeBytes: storedSizeBytes,
          originalName: file.originalname ?? null,
          uploadedByUserId: user.id,
          chatId,
        },
      });

      return {
        fileId: created.id,
        url: created.url,
        mimeType: created.mimeType!,
        sizeBytes: created.sizeBytes!,
        originalName: created.originalName,
        type: created.type,
      };
    } catch (err) {
      // uploaded.storageKey holds the full S3 key (public/...) for cleanup
      if (uploaded?.storageKey) {
        await this.storage.deleteObject(uploaded.storageKey).catch(() => undefined);
      }
      throw err;
    }
  }

  async deleteAttachment(user: User, fileId: string): Promise<void> {
    const storageKey = await this.prisma.$transaction(async (tx) => {
      const file = await tx.file.findUnique({
        where: { id: fileId },
        select: { id: true, uploadedByUserId: true, type: true, storageKey: true },
      });

      if (!file) throw new NotFoundException('Attachment not found');

      if (file.uploadedByUserId !== user.id) {
        throw new ForbiddenException('You can only delete attachments you uploaded');
      }

      if (!DELETABLE_ATTACHMENT_TYPES.has(file.type)) {
        throw new BadRequestException('Invalid attachment type');
      }

      const inUse = await tx.messageAttachment.findFirst({
        where: { fileId },
        select: { id: true },
      });

      if (inUse) throw new ConflictException('Attachment already sent in a message');

      await tx.file.delete({ where: { id: fileId } });
      return file.storageKey;
    });

    if (storageKey) {
      await this.storage.deleteObject(`public/${storageKey}`).catch((err) => {
        this.logger.warn(`Failed to delete S3 object for fileId=${fileId}: ${String(err)}`);
      });
    }
  }

  // ─── Branching helpers ────────────────────────────────────────────────────────

  private isImageMimeType(mime: string): boolean {
    return CHAT_IMAGE_MIME_TYPES.has(mime);
  }

  private isFileMimeType(mime: string): boolean {
    return CHAT_FILE_MIME_TYPES.has(mime);
  }

  // ─── Magic-bytes validation (file branch only; images are validated by sharp) ─

  private validateMagicBytes(file: Express.Multer.File): void {
    const buf = file.buffer;
    const mime = file.mimetype;

    if (mime === 'application/pdf') {
      if (buf.length < 4 || buf.toString('ascii', 0, 4) !== '%PDF') {
        throw new BadRequestException('File content does not match declared MIME type');
      }
      return;
    }

    if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      // DOCX is a ZIP container: PK\x03\x04
      if (
        buf.length < 4 ||
        buf[0] !== 0x50 ||
        buf[1] !== 0x4b ||
        buf[2] !== 0x03 ||
        buf[3] !== 0x04
      ) {
        throw new BadRequestException('File content does not match declared MIME type');
      }
      return;
    }

    if (mime === 'application/msword') {
      // DOC is OLE Compound File Binary: D0 CF 11 E0
      if (
        buf.length < 4 ||
        buf[0] !== 0xd0 ||
        buf[1] !== 0xcf ||
        buf[2] !== 0x11 ||
        buf[3] !== 0xe0
      ) {
        throw new BadRequestException('File content does not match declared MIME type');
      }
      return;
    }

    // text/plain: no reliable magic-bytes signature, skip
  }

  private buildStorageKey(chatId: string, originalName: string, isImage: boolean): string {
    const uuid = randomUUID();
    if (isImage) return `chat/${chatId}/${uuid}.webp`;
    const ext = this.extractExtension(originalName) ?? '';
    return `chat/${chatId}/${uuid}${ext}`;
  }

  // ─── Image processing ─────────────────────────────────────────────────────────

  private async processImage(
    file: Express.Multer.File,
  ): Promise<{ buffer: Buffer; mimeType: string; sizeBytes: number }> {
    let imageBuffer = file.buffer;

    if (file.mimetype === 'image/heic' || file.mimetype === 'image/heif') {
      // quality: 1 = 100% for heic-convert (range 0–1); keeps intermediate JPEG lossless
      // before sharp re-encodes to WebP at 85%
      // TODO: HEIC conversion currently buffers intermediate JPEG in memory.
      // If large-scale HEIC uploads become common,
      // consider streaming/temp-file optimization.
      const jpegBuffer = await convert({
        buffer: imageBuffer as unknown as ArrayBufferLike,
        format: 'JPEG',
        quality: 1,
      });
      imageBuffer = Buffer.from(jpegBuffer);
    }

    let webpBuffer: Buffer;
    try {
      webpBuffer = await sharp(imageBuffer, {
        // Reject images that would decompress beyond 25 MP (≈5000×5000).
        // Prevents pixel-bomb / memory-exhaustion attacks.
        limitInputPixels: 25_000_000,
      })
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
    } catch (sharpErr) {
      const msg = sharpErr instanceof Error ? sharpErr.message : '';
      if (msg.includes('Input image exceeds pixel limit')) {
        throw new BadRequestException('Image dimensions are too large');
      }
      throw new BadRequestException('Invalid image: file could not be processed');
    }

    return { buffer: webpBuffer, mimeType: 'image/webp', sizeBytes: webpBuffer.byteLength };
  }

  // ─── Shared validation ────────────────────────────────────────────────────────

  private validateFile(file: Express.Multer.File): void {
    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('File is empty');
    }

    const originalName = file.originalname ?? '';

    if (originalName.length > CHAT_ATTACHMENT_MAX_FILENAME_LENGTH) {
      throw new BadRequestException(
        `File name must not exceed ${CHAT_ATTACHMENT_MAX_FILENAME_LENGTH} characters`,
      );
    }

    if (file.size > CHAT_ATTACHMENT_MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException('File size exceeds the 15MB limit');
    }

    if (!CHAT_ATTACHMENT_ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type: ${file.mimetype}. Allowed: ${SUPPORTED_ATTACHMENT_TYPES_LABEL}`,
      );
    }

    const ext = this.extractExtension(originalName);
    if (ext === null) {
      throw new BadRequestException('File extension is required');
    }

    if (!CHAT_ATTACHMENT_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `Unsupported file extension: ${ext}. Allowed: ${SUPPORTED_ATTACHMENT_EXTENSIONS_LABEL}`,
      );
    }
  }

  private extractExtension(filename: string): string | null {
    const lower = filename.toLowerCase();
    const dot = lower.lastIndexOf('.');
    return dot === -1 ? null : lower.slice(dot);
  }
}
