import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BusinessStatus, Chat, Message, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

import { ChatGateway } from './chat.gateway';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chatGateway: ChatGateway,
  ) {}

  async createChat(userId: string, businessId: string): Promise<Chat> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });

    if (!user || user.role !== UserRole.END_USER) {
      throw new ForbiddenException('Only end users can create chats');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const business = await tx.business.findUnique({
          where: { id: businessId },
          select: { id: true, ownerUserId: true, status: true },
        });

        if (!business) throw new NotFoundException('Business not found');
        if (business.status !== BusinessStatus.ACTIVE)
          throw new BadRequestException('Business is not active');
        if (userId === business.ownerUserId)
          throw new BadRequestException('Cannot create chat with your own business');

        const chat = await tx.chat.create({ data: { userId, businessId } });
        const now = new Date();

        await tx.chatParticipant.createMany({
          data: [
            { chatId: chat.id, userId, lastReadAt: now },
            { chatId: chat.id, userId: business.ownerUserId, lastReadAt: now },
          ],
        });

        return chat;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.recoverExistingChat(userId, businessId);
      }
      throw error;
    }
  }

  async sendMessage(chatId: string, senderId: string, text: string): Promise<Message> {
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

    return message;
  }

  async getMessages(
    chatId: string,
    userId: string,
    cursor?: { createdAt: string; id: string },
    limit = 20,
  ): Promise<{ items: Message[]; nextCursor: { createdAt: string; id: string } | null }> {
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

    const messages = await this.prisma.message.findMany({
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
    });

    messages.reverse();

    const nextCursor =
      messages.length === take
        ? { createdAt: messages[0].createdAt.toISOString(), id: messages[0].id }
        : null;

    return { items: messages, nextCursor };
  }

  async getChats(userId: string): Promise<
    {
      id: string;
      lastMessageText: string | null;
      lastMessageAt: string | null;
      unreadCount: number;
      business: { id: string; name: string; logoId: string | null };
      counterpartUser: { id: string; username: string | null };
    }[]
  > {
    const participants = await this.prisma.chatParticipant.findMany({
      where: { userId },
      orderBy: { chat: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
      include: {
        chat: {
          include: {
            business: { select: { id: true, name: true, logoId: true } },
            user: { select: { id: true, username: true } },
          },
        },
      },
    });

    if (participants.length === 0) return [];

    const unreadRows = await this.prisma.$queryRaw<{ chatId: string; unreadCount: number }[]>`
      SELECT
        cp."chatId",
        COUNT(m.id)::int AS "unreadCount"
      FROM chat_participants cp
      LEFT JOIN messages m
        ON m."chatId" = cp."chatId"
        AND m."senderId" != cp."userId"
        AND (cp."lastReadAt" IS NULL OR m."createdAt" > cp."lastReadAt")
      WHERE cp."userId" = ${userId}
      GROUP BY cp."chatId"
    `;

    const unreadMap = new Map(unreadRows.map((r) => [r.chatId, r.unreadCount]));

    return participants.map(({ chat }) => ({
      id: chat.id,
      lastMessageText: chat.lastMessageText,
      lastMessageAt: chat.lastMessageAt ? chat.lastMessageAt.toISOString() : null,
      unreadCount: unreadMap.get(chat.id) ?? 0,
      business: {
        id: chat.business.id,
        name: chat.business.name,
        logoId: chat.business.logoId,
      },
      counterpartUser: {
        id: chat.user.id,
        username: chat.user.username,
      },
    }));
  }

  async markAsRead(chatId: string, userId: string): Promise<void> {
    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new ForbiddenException('You are not a participant of this chat');
    }

    await this.prisma.chatParticipant.update({
      where: { chatId_userId: { chatId, userId } },
      data: { lastReadAt: new Date() },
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
