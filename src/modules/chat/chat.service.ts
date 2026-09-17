import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import {
  BusinessStatus,
  Chat,
  FileType,
  Message,
  NotificationType,
  Prisma,
  User,
  UserRole,
} from '@prisma/client';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { MAX_ATTACHMENTS_PER_MESSAGE, READ_RECEIPT_ID_LIMIT } from './chat.constants';
import { ChatGateway } from './chat.gateway';
import { AttachmentPayload, MessagePayload } from './chat.types';

const ALLOWED_CHAT_ATTACHMENT_TYPES = new Set<FileType>([FileType.CHAT_IMAGE, FileType.CHAT_FILE]);

const MESSAGE_ATTACHMENTS_INCLUDE = {
  orderBy: { position: 'asc' as const },
  select: {
    id: true,
    fileId: true,
    position: true,
    file: {
      select: {
        url: true,
        type: true,
        mimeType: true,
        sizeBytes: true,
        originalName: true,
      },
    },
  },
} as const;

// Re-export for external consumers (e.g. tests, future modules)
export type { AttachmentPayload, MessagePayload };

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ChatGateway))
    private readonly chatGateway: ChatGateway,
    private readonly notificationsService: NotificationsService,
  ) { }

  async createChat(
    currentUser: User,
    dto: { businessId?: string; targetUserId?: string },
    effectiveRole: UserRole | null,
  ): Promise<Chat> {
    let chatUserId: string;
    let chatBusinessId: string;

    // Branch on the *effective* role, not the account role: a business owner who flipped the app
    // into user mode is a customer for the duration of this request and must take the END_USER
    // path — address a business by id and land in the chat as `chat.userId`, like anyone else.
    if (effectiveRole === UserRole.END_USER) {
      if (!dto.businessId) throw new BadRequestException('businessId is required');
      chatUserId = currentUser.id;
      chatBusinessId = dto.businessId;
    } else if (effectiveRole === UserRole.BUSINESS_OWNER) {
      if (!dto.targetUserId) throw new BadRequestException('targetUserId is required');
      const ownedBusiness = await this.prisma.business.findUnique({
        where: { ownerUserId: currentUser.id },
        select: { id: true, status: true },
      });
      if (!ownedBusiness) throw new NotFoundException('Business not found');
      if (ownedBusiness.status !== BusinessStatus.ACTIVE)
        throw new BadRequestException('Business is not active');
      chatUserId = dto.targetUserId;
      chatBusinessId = ownedBusiness.id;
    } else {
      throw new ForbiddenException('Only end users and business owners can create chats');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const business = await tx.business.findUnique({
          where: { id: chatBusinessId },
          select: { id: true, ownerUserId: true, status: true },
        });

        if (!business) throw new NotFoundException('Business not found');

        if (effectiveRole === UserRole.END_USER) {
          if (business.status !== BusinessStatus.ACTIVE)
            throw new BadRequestException('Business is not active');
          if (chatUserId === business.ownerUserId)
            throw new BadRequestException('Cannot create chat with your own business');
        } else {
          const targetUser = await tx.user.findUnique({
            where: { id: chatUserId },
            select: { id: true, role: true },
          });
          if (!targetUser) throw new NotFoundException('User not found');
          // The customer on the other side may now be another business owner running in user
          // mode, so "END_USER only" no longer holds. What stays forbidden is messaging
          // yourself — `business` is the caller's own business, so its owner is the caller.
          if (targetUser.id === business.ownerUserId)
            throw new BadRequestException('Cannot create chat with yourself');
          if (targetUser.role === UserRole.ADMIN)
            throw new BadRequestException('Can only initiate chats with customers');
        }

        const chat = await tx.chat.create({
          data: { userId: chatUserId, businessId: chatBusinessId },
        });
        const now = new Date();

        await tx.chatParticipant.createMany({
          data: [
            { chatId: chat.id, userId: chatUserId, lastReadAt: now },
            { chatId: chat.id, userId: business.ownerUserId, lastReadAt: now },
          ],
        });

        return chat;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.recoverExistingChat(chatUserId, chatBusinessId);
      }
      throw error;
    }
  }

  async sendMessage(
    chatId: string,
    senderId: string,
    text: string | undefined,
    attachmentIds: string[] = [],
  ): Promise<Message & { status: 'sent' | 'read' }> {
    const trimmedText = text?.trim() ?? '';
    const textValue = trimmedText.length > 0 ? trimmedText : null;
    const hasText = textValue !== null;
    const hasAttachments = attachmentIds.length > 0;

    if (!hasText && !hasAttachments) {
      throw new BadRequestException('Message must contain text or at least one attachment');
    }

    if (textValue && textValue.length > 2000) {
      throw new BadRequestException('Message text cannot exceed 2000 characters');
    }

    const preview = textValue
      ? textValue.slice(0, 150)
      : attachmentIds.length > 1
        ? '📷 Photos'
        : '📷 Photo';

    let message: Message;
    let participantIds: string[];
    let customerUserId: string | null;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const participant = await tx.chatParticipant.findUnique({
          where: { chatId_userId: { chatId, userId: senderId } },
        });

        if (!participant) {
          throw new ForbiddenException('You are not a participant of this chat');
        }

        // Read inside the transaction so realtime delivery and the push
        // decision below use the same participant set as the write.
        const participants = await tx.chatParticipant.findMany({
          where: { chatId },
          select: { userId: true },
        });

        if (hasAttachments) {
          if (attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
            throw new BadRequestException(
              `Cannot attach more than ${MAX_ATTACHMENTS_PER_MESSAGE} files per message`,
            );
          }

          if (new Set(attachmentIds).size !== attachmentIds.length) {
            throw new BadRequestException('Duplicate attachment IDs are not allowed');
          }

          const files = await tx.file.findMany({
            where: { id: { in: attachmentIds } },
            select: { id: true, uploadedByUserId: true, type: true, chatId: true },
          });

          if (files.length !== attachmentIds.length) {
            throw new NotFoundException('One or more attachments not found');
          }

          for (const file of files) {
            if (file.uploadedByUserId !== senderId) {
              throw new ForbiddenException('You can only attach files you uploaded');
            }
            if (!ALLOWED_CHAT_ATTACHMENT_TYPES.has(file.type)) {
              throw new BadRequestException(`Unsupported attachment type: ${file.type}`);
            }
            if (file.chatId !== chatId) {
              throw new ForbiddenException('Attachment does not belong to this chat');
            }
          }

          const alreadyUsed = await tx.messageAttachment.findFirst({
            where: { fileId: { in: attachmentIds } },
            select: { id: true },
          });

          if (alreadyUsed) {
            throw new ConflictException('Attachment already used in another message');
          }
        }

        const created = await tx.message.create({
          data: { chatId, senderId, text: textValue },
        });

        if (hasAttachments) {
          try {
            await tx.messageAttachment.createMany({
              data: attachmentIds.map((fileId, index) => ({
                messageId: created.id,
                fileId,
                position: index,
              })),
            });
          } catch (err) {
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
              throw new ConflictException('Attachment already used in another message');
            }
            throw err;
          }
        }

        const updatedChat = await tx.chat.update({
          where: { id: chatId },
          data: {
            lastMessageText: preview,
            lastMessageAt: created.createdAt,
            lastMessageId: created.id,
          },
          select: { userId: true },
        });

        return {
          created,
          participantIds: participants.map((p) => p.userId),
          customerUserId: updatedChat?.userId ?? null,
        };
      });

      message = result.created;
      participantIds = result.participantIds;
      customerUserId = result.customerUserId;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Chat not found');
      }
      // Handles deleteAttachment ↔ sendMessage race
      // where the file disappears before MessageAttachment insert.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException('Attachment no longer exists or was already removed');
      }
      throw error;
    }

    // Attachments are loaded after transaction completion
    // to build the WS/API payload in a single normalized format.
    let loadedAttachments: Parameters<typeof this.serializeMessagePayload>[0]['attachments'] = [];
    if (hasAttachments) {
      loadedAttachments = await this.prisma.messageAttachment.findMany({
        where: { messageId: message.id },
        ...MESSAGE_ATTACHMENTS_INCLUDE,
      });
    }

    const msgPayload = this.serializeMessagePayload(
      { ...message, attachments: loadedAttachments },
      'sent',
    );

    try {
      this.chatGateway.emitNewMessage(chatId, msgPayload, participantIds);
    } catch (error) {
      this.logger.error(`Failed to emit new_message for chat ${chatId}`, error);
    }

    try {
      const recipientId = participantIds.find((id) => id !== senderId);

      // Being connected is not the same as reading this chat: push unless the
      // recipient currently has this chat screen open.
      if (recipientId && !(await this.chatGateway.isViewingChat(recipientId, chatId))) {
        const sender = await this.prisma.user.findUnique({
          where: { id: senderId },
          select: { username: true },
        });
        const rawText = message.text ?? '📷 Photo';
        const preview = rawText.length > 100 ? `${rawText.slice(0, 100)}…` : rawText;
        await this.notificationsService.sendToUser({
          userId: recipientId,
          type: NotificationType.CHAT_MESSAGE,
          title: sender?.username ?? 'New message',
          body: preview,
          // A business owner can sit on either side of a chat, and the app keeps the two sides in
          // separate modes. The hint tells a tap which one to open: the chat's customer is always
          // `chat.userId`, anyone else is there as the business.
          data: {
            chatId,
            messageId: message.id,
            accountMode: recipientId === customerUserId ? 'user' : 'business',
          },
        });
      }
    } catch (error) {
      this.logger.error(`Failed to send push notification for chat ${chatId}`, error);
    }

    return { ...message, status: 'sent' as const };
  }

  async getMessages(
    chatId: string,
    userId: string,
    cursor?: { createdAt: string; id: string },
    limit = 20,
  ): Promise<{
    data: Array<{
      id: string;
      chatId: string;
      senderId: string;
      text: string | null;
      isEdited: boolean;
      isDeleted: boolean;
      createdAt: Date;
      status: 'sent' | 'read';
      attachments: AttachmentPayload[];
    }>;
    meta: {
      nextCursor: string | null;
      totalCount: number;
      totalPages: number;
      hasNextPage: boolean;
    };
  }> {
    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new ForbiddenException('You are not a participant of this chat');
    }

    if (cursor && isNaN(new Date(cursor.createdAt).getTime())) {
      throw new BadRequestException('Invalid cursor');
    }

    const take = Math.min(Math.max(limit, 1), 50);
    const cursorDate = cursor ? new Date(cursor.createdAt) : null;

    const [messages, totalCount, otherParticipant] = await Promise.all([
      this.prisma.message.findMany({
        where: {
          chatId,
          ...(cursorDate && {
            OR: [
              { createdAt: { lt: cursorDate } },
              { createdAt: cursorDate, id: { lt: cursor!.id } },
            ],
          }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
        include: { attachments: MESSAGE_ATTACHMENTS_INCLUDE },
      }),
      this.prisma.message.count({ where: { chatId } }),
      this.prisma.chatParticipant.findFirst({
        where: { chatId, userId: { not: userId } },
        select: { lastReadAt: true },
      }),
    ]);

    const otherLastReadAt = otherParticipant?.lastReadAt ?? null;

    const hasNextPage = messages.length === take;
    const oldest = messages[messages.length - 1];
    const nextCursorRaw =
      hasNextPage && oldest ? { createdAt: oldest.createdAt.toISOString(), id: oldest.id } : null;
    const nextCursor = nextCursorRaw
      ? Buffer.from(JSON.stringify(nextCursorRaw)).toString('base64')
      : null;

    return {
      data: messages.map((message) => {
        const status: 'sent' | 'read' =
          otherLastReadAt && otherLastReadAt >= message.createdAt ? 'read' : 'sent';
        return this.serializeMessagePayload(message, status);
      }),
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / take),
        hasNextPage,
      },
    };
  }

  async getChats(
    currentUser: User,
    effectiveRole: UserRole | null,
    cursor?: { lastMessageAt: string | null; id: string },
    limit = 20,
  ): Promise<{
    data: {
      id: string;
      participantId: string;
      participantName: string | null;
      participantAvatar: string | null;
      participantRole: UserRole | null;
      businessId: string;
      businessName: string;
      lastMessage: string | null;
      lastMessageTime: string | null;
      unreadCount: number;
      isOnline: boolean;
      createdAt: string;
      updatedAt: string;
    }[];
    meta: {
      nextCursor: string | null;
      totalCount: number;
      totalPages: number;
      hasNextPage: boolean;
    };
  }> {
    const userId = currentUser.id;
    const take = Math.min(Math.max(limit, 1), 50);
    const cursorDate = cursor?.lastMessageAt ? new Date(cursor.lastMessageAt) : null;

    // A business owner sits in two disjoint sets of chats: the ones belonging to their business,
    // and the ones where they are themselves the customer. The mode picks a side so the two never
    // show up in one list. ADMIN keeps the unscoped view it had.
    const chatScope: Prisma.ChatWhereInput | null =
      effectiveRole === UserRole.BUSINESS_OWNER
        ? { business: { ownerUserId: userId } }
        : effectiveRole === UserRole.END_USER
          ? { userId }
          : null;

    const scope: Prisma.ChatParticipantWhereInput = { userId };
    if (chatScope) scope.chat = chatScope;

    const where: Prisma.ChatParticipantWhereInput = { ...scope };
    if (cursor) {
      if (cursorDate) {
        where.OR = [
          { chat: { lastMessageAt: { lt: cursorDate } } },
          { chat: { lastMessageAt: cursorDate, id: { lt: cursor.id } } },
          { chat: { lastMessageAt: null } },
        ];
      } else {
        where.chat = { ...chatScope, lastMessageAt: null, id: { lt: cursor.id } };
      }
    }

    const [participants, totalCount] = await Promise.all([
      this.prisma.chatParticipant.findMany({
        where,
        orderBy: [{ chat: { lastMessageAt: { sort: 'desc', nulls: 'last' } } }, { chatId: 'desc' }],
        take,
        include: {
          chat: {
            include: {
              business: {
                select: {
                  id: true,
                  name: true,
                  ownerUserId: true,
                  logo: { select: { url: true } },
                },
              },
              user: {
                select: {
                  id: true,
                  username: true,
                  role: true,
                  avatar: { select: { url: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.chatParticipant.count({ where: scope }),
    ]);

    if (participants.length === 0) {
      return {
        data: [],
        meta: {
          nextCursor: null,
          totalCount,
          totalPages: Math.ceil(totalCount / take) || 0,
          hasNextPage: false,
        },
      };
    }

    const chatIds = participants.map((p) => p.chatId);
    const unreadRows = await this.prisma.$queryRaw<{ chatId: string; unreadCount: number }[]>(
      Prisma.sql`
        SELECT
          cp."chatId",
          COUNT(m.id)::int AS "unreadCount"
        FROM chat_participants cp
        LEFT JOIN messages m
          ON m."chatId" = cp."chatId"
          AND m."senderId" != cp."userId"
          AND (cp."lastReadAt" IS NULL OR m."createdAt" > cp."lastReadAt")
        WHERE cp."userId" = ${userId}
          AND cp."chatId" IN (${Prisma.join(chatIds)})
        GROUP BY cp."chatId"
      `,
    );

    const unreadMap = new Map(unreadRows.map((r) => [r.chatId, r.unreadCount]));

    const hasNextPage = participants.length === take;
    const last = participants[participants.length - 1];
    const nextCursorRaw =
      hasNextPage && last
        ? { lastMessageAt: last.chat.lastMessageAt?.toISOString() ?? null, id: last.chat.id }
        : null;
    const nextCursor = nextCursorRaw
      ? Buffer.from(JSON.stringify(nextCursorRaw)).toString('base64')
      : null;

    // Which side of the conversation the caller is on is decided by the mode, not the account
    // role: in user mode the owner is the customer, so the counterpart to name and picture is the
    // other business — otherwise the list would label every row with the owner's own name.
    const isEndUser = effectiveRole === UserRole.END_USER;

    const data = participants.map(({ chat }) => ({
      id: chat.id,
      participantId: chat.user.id,
      participantName: isEndUser ? chat.business.name : (chat.user.username ?? null),
      participantAvatar: isEndUser
        ? (chat.business.logo?.url ?? null)
        : (chat.user.avatar?.url ?? null),
      participantRole: chat.user.role,
      businessId: chat.business.id,
      businessName: chat.business.name,
      lastMessage: chat.lastMessageText,
      lastMessageTime: chat.lastMessageAt ? chat.lastMessageAt.toISOString() : null,
      unreadCount: unreadMap.get(chat.id) ?? 0,
      isOnline: this.chatGateway.isOnline(
        userId === chat.user.id ? chat.business.ownerUserId : chat.user.id,
      ),
      createdAt: chat.createdAt.toISOString(),
      updatedAt: chat.updatedAt.toISOString(),
    }));

    return {
      data,
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / take),
        hasNextPage,
      },
    };
  }

  async editMessage(
    chatId: string,
    messageId: string,
    userId: string,
    text: string,
  ): Promise<Message> {
    const trimmed = text.trim();

    if (trimmed.length === 0) throw new BadRequestException('Message text cannot be empty');
    if (trimmed.length > 2000)
      throw new BadRequestException('Message text cannot exceed 2000 characters');

    const message = await this.prisma.message.findUnique({ where: { id: messageId } });

    if (!message || message.chatId !== chatId) throw new NotFoundException('Message not found');
    if (message.senderId !== userId)
      throw new ForbiddenException('You can only edit your own messages');
    if (message.isDeleted) throw new BadRequestException('Cannot edit a deleted message');

    const updated = await this.prisma.message.update({
      where: { id: messageId },
      data: { text: trimmed, isEdited: true },
    });

    try {
      this.chatGateway.emitMessageUpdated(
        chatId,
        updated,
        await this.getChatParticipantIds(chatId),
      );
    } catch (error) {
      this.logger.error(`Failed to emit message_updated for chat ${chatId}`, error);
    }

    return updated;
  }

  async deleteMessage(chatId: string, messageId: string, userId: string): Promise<void> {
    const message = await this.prisma.message.findUnique({ where: { id: messageId } });

    if (!message || message.chatId !== chatId) throw new NotFoundException('Message not found');
    if (message.senderId !== userId)
      throw new ForbiddenException('You can only delete your own messages');
    if (message.isDeleted) return;

    await this.prisma.message.update({
      where: { id: messageId },
      data: { isDeleted: true },
    });

    try {
      this.chatGateway.emitMessageDeleted(
        chatId,
        messageId,
        await this.getChatParticipantIds(chatId),
      );
    } catch (error) {
      this.logger.error(`Failed to emit message_deleted for chat ${chatId}`, error);
    }
  }

  // Single implementation of the read watermark: both the HTTP endpoint and the
  // gateway's mark_read handler go through here.
  async markAsRead(chatId: string, userId: string, messageIds: string[]): Promise<void> {
    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new ForbiddenException('You are not a participant of this chat');
    }

    if (messageIds.length === 0) return;

    // Advance lastReadAt to the latest createdAt among the supplied
    // messageIds (messages must belong to this chat).
    const latest = await this.prisma.message.findFirst({
      where: { id: { in: messageIds }, chatId },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!latest) return;

    const previousLastReadAt = participant.lastReadAt;

    if (previousLastReadAt && previousLastReadAt >= latest.createdAt) return;

    await this.prisma.chatParticipant.update({
      where: { chatId_userId: { chatId, userId } },
      data: { lastReadAt: latest.createdAt },
    });

    try {
      // The ids this advance flipped, newest first. Capped: the watermark in
      // the event covers the rest, and getMessages recomputes status anyway.
      const [newlyRead, participantIds] = await Promise.all([
        this.prisma.message.findMany({
          where: {
            chatId,
            senderId: { not: userId },
            createdAt: {
              lte: latest.createdAt,
              ...(previousLastReadAt ? { gt: previousLastReadAt } : {}),
            },
          },
          select: { id: true },
          orderBy: { createdAt: 'desc' },
          take: READ_RECEIPT_ID_LIMIT,
        }),
        this.getChatParticipantIds(chatId),
      ]);

      // messages_read events are intentionally idempotent.
      // Clients should safely handle duplicate read notifications.
      this.chatGateway.emitMessagesRead(
        chatId,
        {
          userId,
          messageIds: newlyRead.map((m) => m.id),
          lastReadAt: latest.createdAt,
        },
        participantIds,
      );
    } catch (error) {
      this.logger.error(`Failed to emit messages_read for chat ${chatId}`, error);
    }
  }

  private async getChatParticipantIds(chatId: string): Promise<string[]> {
    const participants = await this.prisma.chatParticipant.findMany({
      where: { chatId },
      select: { userId: true },
    });
    return participants.map((p) => p.userId);
  }

  private async recoverExistingChat(userId: string, businessId: string): Promise<Chat> {
    try {
      const existingChat = await this.prisma.chat.findUniqueOrThrow({
        where: { userId_businessId: { userId, businessId } },
      });

      const business = await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { ownerUserId: true },
      });

      await this.prisma.chatParticipant.createMany({
        data: [
          { chatId: existingChat.id, userId, lastReadAt: new Date() },
          { chatId: existingChat.id, userId: business.ownerUserId, lastReadAt: new Date() },
        ],
        skipDuplicates: true,
      });

      return existingChat;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Chat not found');
      }
      throw error;
    }
  }

  private serializeMessagePayload(
    message: {
      id: string;
      chatId: string;
      senderId: string;
      text: string | null;
      isEdited: boolean;
      isDeleted: boolean;
      createdAt: Date;
      attachments: Array<{
        id: string;
        fileId: string;
        position: number;
        file: {
          url: string;
          type: FileType;
          mimeType: string | null;
          sizeBytes: number | null;
          originalName: string | null;
        };
      }>;
    },
    status: 'sent' | 'read',
  ): MessagePayload {
    return {
      id: message.id,
      chatId: message.chatId,
      senderId: message.senderId,
      text: message.text,
      isEdited: message.isEdited,
      isDeleted: message.isDeleted,
      createdAt: message.createdAt,
      status,
      // Attachments remain stored after soft-delete.
      // They are hidden from API responses but preserved for audit/recovery purposes.
      attachments: message.isDeleted ? [] : message.attachments.map((a) => this.mapAttachment(a)),
    };
  }

  private mapAttachment(attachment: {
    id: string;
    fileId: string;
    position: number;
    file: {
      url: string;
      type: FileType;
      mimeType: string | null;
      sizeBytes: number | null;
      originalName: string | null;
    };
  }): AttachmentPayload {
    return {
      id: attachment.id,
      fileId: attachment.fileId,
      url: attachment.file.url,
      type: attachment.file.type,
      mimeType: attachment.file.mimeType,
      sizeBytes: attachment.file.sizeBytes,
      originalName: attachment.file.originalName,
      position: attachment.position,
    };
  }
}
