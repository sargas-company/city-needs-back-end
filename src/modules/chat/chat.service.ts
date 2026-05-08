import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BusinessStatus, Chat, Message, NotificationType, Prisma, User, UserRole } from '@prisma/client';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { ChatGateway } from './chat.gateway';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chatGateway: ChatGateway,
    private readonly notificationsService: NotificationsService,
  ) {}

  async createChat(currentUser: User, dto: { businessId?: string; targetUserId?: string }): Promise<Chat> {
    let chatUserId: string;
    let chatBusinessId: string;

    if (currentUser.role === UserRole.END_USER) {
      if (!dto.businessId) throw new BadRequestException('businessId is required');
      chatUserId = currentUser.id;
      chatBusinessId = dto.businessId;
    } else if (currentUser.role === UserRole.BUSINESS_OWNER) {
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

        if (currentUser.role === UserRole.END_USER) {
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
          if (targetUser.role !== UserRole.END_USER)
            throw new BadRequestException('Can only initiate chats with end users');
        }

        const chat = await tx.chat.create({ data: { userId: chatUserId, businessId: chatBusinessId } });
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

  async sendMessage(chatId: string, senderId: string, text: string): Promise<Message & { status: 'sent' | 'read' }> {
    const trimmed = text.trim();

    if (trimmed.length === 0) {
      throw new BadRequestException('Message text cannot be empty');
    }

    if (trimmed.length > 2000) {
      throw new BadRequestException('Message text cannot exceed 2000 characters');
    }

    let message: Message;
    try {
      message = await this.prisma.$transaction(async (tx) => {
        const participant = await tx.chatParticipant.findUnique({
          where: { chatId_userId: { chatId, userId: senderId } },
        });

        if (!participant) {
          throw new ForbiddenException('You are not a participant of this chat');
        }

        const created = await tx.message.create({
          data: { chatId, senderId, text: trimmed },
        });

        const preview = trimmed.slice(0, 150);

        await tx.chat.update({
          where: { id: chatId },
          data: {
            lastMessageText: preview,
            lastMessageAt: created.createdAt,
            lastMessageId: created.id,
          },
        });

        return created;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Chat not found');
      }
      throw error;
    }

    try {
      this.chatGateway.emitNewMessage(chatId, message);
    } catch (error) {
      this.logger.error(`Failed to emit new_message for chat ${chatId}`, error);
    }

    try {
      const [recipient, sender] = await Promise.all([
        this.prisma.chatParticipant.findFirst({
          where: { chatId, userId: { not: senderId } },
          select: { userId: true },
        }),
        this.prisma.user.findUnique({
          where: { id: senderId },
          select: { username: true },
        }),
      ]);

      if (recipient && !this.chatGateway.isOnline(recipient.userId)) {
        const preview = message.text.length > 100 ? `${message.text.slice(0, 100)}…` : message.text;
        await this.notificationsService.sendToUser({
          userId: recipient.userId,
          type: NotificationType.CHAT_MESSAGE,
          title: sender?.username ?? 'New message',
          body: preview,
          data: { chatId, messageId: message.id },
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
    data: (Message & { status: 'sent' | 'read' })[];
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
    const nextCursorRaw = hasNextPage && oldest
      ? { createdAt: oldest.createdAt.toISOString(), id: oldest.id }
      : null;
    const nextCursor = nextCursorRaw
      ? Buffer.from(JSON.stringify(nextCursorRaw)).toString('base64')
      : null;

    return {
      data: messages.map((message) => ({
        ...message,
        status: (otherLastReadAt && otherLastReadAt >= message.createdAt ? 'read' : 'sent') as 'sent' | 'read',
      })),
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / take),
        hasNextPage,
      },
    };
  }

  async getChats(
    userId: string,
    cursor?: { lastMessageAt: string | null; id: string },
    limit = 20,
  ): Promise<{
    data: {
      id: string;
      participantId: string;
      participantName: string | null;
      participantAvatar: null;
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
    const take = Math.min(Math.max(limit, 1), 50);
    const cursorDate = cursor?.lastMessageAt ? new Date(cursor.lastMessageAt) : null;

    const where: Prisma.ChatParticipantWhereInput = { userId };
    if (cursor) {
      if (cursorDate) {
        where.OR = [
          { chat: { lastMessageAt: { lt: cursorDate } } },
          { chat: { lastMessageAt: cursorDate, id: { lt: cursor.id } } },
          { chat: { lastMessageAt: null } },
        ];
      } else {
        where.chat = { lastMessageAt: null, id: { lt: cursor.id } };
      }
    }

    const [participants, totalCount] = await Promise.all([
      this.prisma.chatParticipant.findMany({
        where,
        orderBy: [
          { chat: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
          { chatId: 'desc' },
        ],
        take,
        include: {
          chat: {
            include: {
              business: { select: { id: true, name: true, logoId: true, ownerUserId: true } },
              user: { select: { id: true, username: true, role: true } },
            },
          },
        },
      }),
      this.prisma.chatParticipant.count({ where: { userId } }),
    ]);

    if (participants.length === 0) {
      return {
        data: [],
        meta: { nextCursor: null, totalCount, totalPages: Math.ceil(totalCount / take) || 0, hasNextPage: false },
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

    const data = participants.map(({ chat }) => ({
      id: chat.id,
      participantId: chat.user.id,
      participantName: chat.user.username,
      participantAvatar: null,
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
    if (trimmed.length > 2000) throw new BadRequestException('Message text cannot exceed 2000 characters');

    const message = await this.prisma.message.findUnique({ where: { id: messageId } });

    if (!message || message.chatId !== chatId) throw new NotFoundException('Message not found');
    if (message.senderId !== userId) throw new ForbiddenException('You can only edit your own messages');
    if (message.isDeleted) throw new BadRequestException('Cannot edit a deleted message');

    const updated = await this.prisma.message.update({
      where: { id: messageId },
      data: { text: trimmed, isEdited: true },
    });

    try {
      this.chatGateway.emitMessageUpdated(chatId, updated);
    } catch (error) {
      this.logger.error(`Failed to emit message_updated for chat ${chatId}`, error);
    }

    return updated;
  }

  async deleteMessage(chatId: string, messageId: string, userId: string): Promise<void> {
    const message = await this.prisma.message.findUnique({ where: { id: messageId } });

    if (!message || message.chatId !== chatId) throw new NotFoundException('Message not found');
    if (message.senderId !== userId) throw new ForbiddenException('You can only delete your own messages');
    if (message.isDeleted) return;

    await this.prisma.message.update({
      where: { id: messageId },
      data: { isDeleted: true },
    });

    try {
      this.chatGateway.emitMessageDeleted(chatId, messageId);
    } catch (error) {
      this.logger.error(`Failed to emit message_deleted for chat ${chatId}`, error);
    }
  }

  async markAsRead(chatId: string, userId: string, messageIds: string[]): Promise<void> {
    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new ForbiddenException('You are not a participant of this chat');
    }

    const latest = await this.prisma.message.findFirst({
      where: { id: { in: messageIds }, chatId },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!latest) return;

    if (participant.lastReadAt && participant.lastReadAt >= latest.createdAt) return;

    await this.prisma.chatParticipant.update({
      where: { chatId_userId: { chatId, userId } },
      data: { lastReadAt: latest.createdAt },
    });

    try {
      this.chatGateway.emitMessagesRead(chatId, userId);
    } catch (error) {
      this.logger.error(`Failed to emit messages_read for chat ${chatId}`, error);
    }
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
}
