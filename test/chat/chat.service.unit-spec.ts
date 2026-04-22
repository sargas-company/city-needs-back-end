import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BusinessStatus, UserRole } from '@prisma/client';
import { Prisma } from '@prisma/client';

import { ChatGateway } from '../../src/modules/chat/chat.gateway';
import { ChatService } from '../../src/modules/chat/chat.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const makePrismaError = (code: string) =>
  Object.assign(new Prisma.PrismaClientKnownRequestError('error', { code, clientVersion: '0' }), {
    code,
  });
describe('ChatService', () => {
  let service: ChatService;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    user: { findUnique: jest.Mock };
    business: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock };
    chat: { create: jest.Mock; findUniqueOrThrow: jest.Mock; update: jest.Mock };
    chatParticipant: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      createMany: jest.Mock;
      update: jest.Mock;
    };
    message: { create: jest.Mock; findMany: jest.Mock };
  };
  let chatGateway: { emitNewMessage: jest.Mock; emitMessagesRead: jest.Mock };

  const setupTransaction = () => {
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      user: { findUnique: jest.fn() },
      business: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
      chat: { create: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() },
      chatParticipant: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        createMany: jest.fn(),
        update: jest.fn(),
      },
      message: { create: jest.fn(), findMany: jest.fn() },
    };

    chatGateway = {
      emitNewMessage: jest.fn(),
      emitMessagesRead: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: PrismaService, useValue: prisma },
        { provide: ChatGateway, useValue: chatGateway },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
    setupTransaction();
  });

  const userId = 'user-1';
  const ownerId = 'owner-1';
  const businessId = 'biz-1';
  const chatId = 'chat-1';
  const messageId = 'msg-1';

  const endUser = { id: userId, role: UserRole.END_USER };
  const activeBusiness = { id: businessId, ownerUserId: ownerId, status: BusinessStatus.ACTIVE };
  const participant = { chatId, userId };
  const createdChat = { id: chatId, userId, businessId };

  // ── createChat ────────────────────────────────────────────

  describe('createChat', () => {
    it('should throw ForbiddenException if user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.createChat(userId, businessId)).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if user is not END_USER', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId, role: UserRole.BUSINESS_OWNER });

      await expect(service.createChat(userId, businessId)).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if business not found', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.createChat(userId, businessId)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if business is not ACTIVE', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.business.findUnique.mockResolvedValue({
        ...activeBusiness,
        status: BusinessStatus.PENDING,
      });

      await expect(service.createChat(userId, businessId)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if user is the business owner', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId, role: UserRole.END_USER });
      prisma.business.findUnique.mockResolvedValue({ ...activeBusiness, ownerUserId: userId });

      await expect(service.createChat(userId, businessId)).rejects.toThrow(BadRequestException);
    });

    it('should create chat and participants on happy path', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.chat.create.mockResolvedValue(createdChat);
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 2 });

      const result = await service.createChat(userId, businessId);

      expect(result).toEqual(createdChat);
      expect(prisma.chat.create).toHaveBeenCalledWith({ data: { userId, businessId } });
      expect(prisma.chatParticipant.createMany).toHaveBeenCalledWith({
        data: expect.arrayContaining([
          expect.objectContaining({ chatId, userId }),
          expect.objectContaining({ chatId, userId: ownerId }),
        ]),
      });
    });

    it('should run create + createMany inside $transaction', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.chat.create.mockResolvedValue(createdChat);
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 2 });

      await service.createChat(userId, businessId);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('should recover existing chat on P2002 (race condition)', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.$transaction.mockRejectedValue(makePrismaError('P2002'));
      prisma.chat.findUniqueOrThrow.mockResolvedValue(createdChat);
      prisma.business.findUniqueOrThrow.mockResolvedValue({ ownerUserId: ownerId });
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 0 });

      const result = await service.createChat(userId, businessId);

      expect(result).toEqual(createdChat);
    });

    it('should rethrow non-P2002 errors from transaction', async () => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.$transaction.mockRejectedValue(new Error('unexpected'));

      await expect(service.createChat(userId, businessId)).rejects.toThrow('unexpected');
    });
  });

  // ── sendMessage ───────────────────────────────────────────

  describe('sendMessage', () => {
    it('should throw BadRequestException for empty text', async () => {
      await expect(service.sendMessage(chatId, userId, '   ')).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for text exceeding 2000 chars', async () => {
      await expect(service.sendMessage(chatId, userId, 'a'.repeat(2001))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw ForbiddenException if user is not a participant (checked inside tx)', async () => {
      // participant check is inside $transaction — tx === prisma in mock
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      await expect(service.sendMessage(chatId, userId, 'Hello')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('should create message and update chat on happy path', async () => {
      const createdAt = new Date();
      const message = { id: messageId, chatId, senderId: userId, text: 'Hello', createdAt };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      const result = await service.sendMessage(chatId, userId, 'Hello');

      expect(result).toEqual(message);
      expect(prisma.message.create).toHaveBeenCalledWith({
        data: { chatId, senderId: userId, text: 'Hello' },
      });
      expect(prisma.chat.update).toHaveBeenCalledWith({
        where: { id: chatId },
        data: {
          lastMessageText: 'Hello',
          lastMessageAt: createdAt,
          lastMessageId: messageId,
        },
      });
    });

    it('should trim text before saving', async () => {
      const message = {
        id: messageId,
        chatId,
        senderId: userId,
        text: 'Hello',
        createdAt: new Date(),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await service.sendMessage(chatId, userId, '  Hello  ');

      expect(prisma.message.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ text: 'Hello' }),
      });
    });

    it('should truncate preview to 150 chars for lastMessageText', async () => {
      const longText = 'a'.repeat(300);
      const message = {
        id: messageId,
        chatId,
        senderId: userId,
        text: longText,
        createdAt: new Date(),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await service.sendMessage(chatId, userId, longText);

      expect(prisma.chat.update).toHaveBeenCalledWith({
        where: { id: chatId },
        data: expect.objectContaining({ lastMessageText: 'a'.repeat(150) }),
      });
    });

    it('should run participant check + message.create + chat.update inside $transaction', async () => {
      const message = {
        id: messageId,
        chatId,
        senderId: userId,
        text: 'Hi',
        createdAt: new Date(),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await service.sendMessage(chatId, userId, 'Hi');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('should throw NotFoundException on P2025 (chat deleted mid-request)', async () => {
      prisma.$transaction.mockRejectedValue(makePrismaError('P2025'));

      await expect(service.sendMessage(chatId, userId, 'Hi')).rejects.toThrow(NotFoundException);
    });

    it('should emit new_message after successful transaction', async () => {
      const message = {
        id: messageId,
        chatId,
        senderId: userId,
        text: 'Hello',
        createdAt: new Date(),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await service.sendMessage(chatId, userId, 'Hello');

      expect(chatGateway.emitNewMessage).toHaveBeenCalledWith(chatId, message);
    });

    it('should NOT emit if transaction fails', async () => {
      prisma.$transaction.mockRejectedValue(makePrismaError('P2025'));

      await expect(service.sendMessage(chatId, userId, 'Hi')).rejects.toThrow();
      expect(chatGateway.emitNewMessage).not.toHaveBeenCalled();
    });

    it('should still return message if emit throws (emit does not break API)', async () => {
      const message = {
        id: messageId,
        chatId,
        senderId: userId,
        text: 'Hello',
        createdAt: new Date(),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});
      chatGateway.emitNewMessage.mockImplementation(() => {
        throw new Error('ws error');
      });

      const result = await service.sendMessage(chatId, userId, 'Hello');

      expect(result).toEqual(message);
    });
  });

  // ── sendMessage race condition ────────────────────────────

  describe('sendMessage — race condition', () => {
    it('should handle two parallel sends without data loss', async () => {
      const msg1 = {
        id: 'msg-1',
        chatId,
        senderId: userId,
        text: 'first',
        createdAt: new Date(1000),
      };
      const msg2 = {
        id: 'msg-2',
        chatId,
        senderId: userId,
        text: 'second',
        createdAt: new Date(2000),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValueOnce(msg1).mockResolvedValueOnce(msg2);
      prisma.chat.update.mockResolvedValue({});

      const [result1, result2] = await Promise.all([
        service.sendMessage(chatId, userId, 'first'),
        service.sendMessage(chatId, userId, 'second'),
      ]);

      expect(result1).toEqual(msg1);
      expect(result2).toEqual(msg2);
      expect(prisma.message.create).toHaveBeenCalledTimes(2);
      expect(chatGateway.emitNewMessage).toHaveBeenCalledTimes(2);
    });

    it('should emit for both messages even if first emit throws', async () => {
      const msg1 = { id: 'msg-1', chatId, senderId: userId, text: 'a', createdAt: new Date(1000) };
      const msg2 = { id: 'msg-2', chatId, senderId: userId, text: 'b', createdAt: new Date(2000) };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValueOnce(msg1).mockResolvedValueOnce(msg2);
      prisma.chat.update.mockResolvedValue({});
      chatGateway.emitNewMessage.mockImplementationOnce(() => {
        throw new Error('ws blip');
      });

      const [result1, result2] = await Promise.all([
        service.sendMessage(chatId, userId, 'a'),
        service.sendMessage(chatId, userId, 'b'),
      ]);

      // both REST responses still succeed
      expect(result1).toEqual(msg1);
      expect(result2).toEqual(msg2);
    });

    it('very fast double send without await — both messages created and emitted', async () => {
      const msg1 = {
        id: 'msg-1',
        chatId,
        senderId: userId,
        text: 'fast-1',
        createdAt: new Date(1000),
      };
      const msg2 = {
        id: 'msg-2',
        chatId,
        senderId: userId,
        text: 'fast-2',
        createdAt: new Date(2000),
      };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.create.mockResolvedValueOnce(msg1).mockResolvedValueOnce(msg2);
      prisma.chat.update.mockResolvedValue({});

      // fire both without awaiting the first
      const p1 = service.sendMessage(chatId, userId, 'fast-1');
      const p2 = service.sendMessage(chatId, userId, 'fast-2');

      const [r1, r2] = await Promise.all([p1, p2]);

      expect(r1.id).toBe('msg-1');
      expect(r2.id).toBe('msg-2');
      expect(prisma.message.create).toHaveBeenCalledTimes(2);
      expect(chatGateway.emitNewMessage).toHaveBeenCalledTimes(2);
      expect(chatGateway.emitNewMessage).toHaveBeenNthCalledWith(1, chatId, msg1);
      expect(chatGateway.emitNewMessage).toHaveBeenNthCalledWith(2, chatId, msg2);
    });
  });

  // ── getMessages ───────────────────────────────────────────

  describe('getMessages', () => {
    it('should throw ForbiddenException if user is not a participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      await expect(service.getMessages(chatId, userId)).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException for invalid cursor date', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);

      await expect(
        service.getMessages(chatId, userId, { createdAt: 'not-a-date', id: 'x' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should return messages in ascending order (oldest first)', async () => {
      const now = new Date();
      const older = new Date(now.getTime() - 1000);
      const msgs = [
        { id: 'msg-2', createdAt: now },
        { id: 'msg-1', createdAt: older },
      ];

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue(msgs);

      const result = await service.getMessages(chatId, userId);

      expect(result.items[0].id).toBe('msg-1');
      expect(result.items[1].id).toBe('msg-2');
    });

    it('should return nextCursor when messages fill the page', async () => {
      const now = new Date();
      const msgs = Array.from({ length: 20 }, (_, i) => ({
        id: `msg-${i}`,
        createdAt: new Date(now.getTime() - i * 1000),
      }));
      // after reverse: oldest is msgs[19] which has the smallest timestamp
      const oldestAfterReverse = msgs[msgs.length - 1];

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue(msgs);

      const result = await service.getMessages(chatId, userId, undefined, 20);

      expect(result.nextCursor).toEqual({
        createdAt: oldestAfterReverse.createdAt.toISOString(),
        id: oldestAfterReverse.id,
      });
    });

    it('should return nextCursor = null when messages are fewer than limit', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue([{ id: 'msg-1', createdAt: new Date() }]);

      const result = await service.getMessages(chatId, userId, undefined, 20);

      expect(result.nextCursor).toBeNull();
    });

    it('should query with OR cursor condition when cursor is provided', async () => {
      const cursorDate = new Date('2024-01-01T12:00:00Z');
      const cursor = { createdAt: cursorDate.toISOString(), id: 'cursor-msg' };

      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue([]);

      await service.getMessages(chatId, userId, cursor);

      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              { createdAt: { lt: cursorDate } },
              { createdAt: cursorDate, id: { lt: 'cursor-msg' } },
            ]),
          }),
        }),
      );
    });

    it('should clamp limit to max 50', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue([]);

      await service.getMessages(chatId, userId, undefined, 999);

      expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));
    });

    it('should clamp limit to min 1', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.message.findMany.mockResolvedValue([]);

      await service.getMessages(chatId, userId, undefined, 0);

      expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 1 }));
    });
  });

  // ── getChats ──────────────────────────────────────────────

  describe('getChats', () => {
    it('should return empty array if user has no chats', async () => {
      prisma.chatParticipant.findMany.mockResolvedValue([]);

      const result = await service.getChats(userId);

      expect(result).toEqual([]);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('should return mapped chats with unread counts', async () => {
      const lastMessageAt = new Date('2024-06-01T10:00:00Z');
      const participants = [
        {
          chat: {
            id: chatId,
            lastMessageText: 'Hey',
            lastMessageAt,
            business: { id: businessId, name: 'Acme', logoId: null },
            user: { id: userId, username: 'john' },
          },
        },
      ];

      prisma.chatParticipant.findMany.mockResolvedValue(participants);
      prisma.$queryRaw.mockResolvedValue([{ chatId, unreadCount: 3 }]);

      const result = await service.getChats(userId);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        id: chatId,
        lastMessageText: 'Hey',
        lastMessageAt: lastMessageAt.toISOString(),
        unreadCount: 3,
        business: { id: businessId, name: 'Acme', logoId: null },
        counterpartUser: { id: userId, username: 'john' },
      });
    });

    it('should default unreadCount to 0 for chats missing from $queryRaw result', async () => {
      const participants = [
        {
          chat: {
            id: chatId,
            lastMessageText: null,
            lastMessageAt: null,
            business: { id: businessId, name: 'Acme', logoId: null },
            user: { id: userId, username: null },
          },
        },
      ];

      prisma.chatParticipant.findMany.mockResolvedValue(participants);
      prisma.$queryRaw.mockResolvedValue([]);

      const result = await service.getChats(userId);

      expect(result[0].unreadCount).toBe(0);
    });

    it('should return lastMessageAt = null if chat has no messages yet', async () => {
      const participants = [
        {
          chat: {
            id: chatId,
            lastMessageText: null,
            lastMessageAt: null,
            business: { id: businessId, name: 'Acme', logoId: null },
            user: { id: userId, username: null },
          },
        },
      ];

      prisma.chatParticipant.findMany.mockResolvedValue(participants);
      prisma.$queryRaw.mockResolvedValue([{ chatId, unreadCount: 0 }]);

      const result = await service.getChats(userId);

      expect(result[0].lastMessageAt).toBeNull();
    });
  });

  // ── markAsRead ────────────────────────────────────────────

  describe('markAsRead', () => {
    it('should throw ForbiddenException if not a participant (explicit findUnique check)', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      await expect(service.markAsRead(chatId, userId)).rejects.toThrow(ForbiddenException);
      expect(prisma.chatParticipant.update).not.toHaveBeenCalled();
    });

    it('should update lastReadAt for the participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.chatParticipant.update.mockResolvedValue({});

      await service.markAsRead(chatId, userId);

      expect(prisma.chatParticipant.update).toHaveBeenCalledWith({
        where: { chatId_userId: { chatId, userId } },
        data: { lastReadAt: expect.any(Date) },
      });
    });

    it('should emit messages_read after successful update', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.chatParticipant.update.mockResolvedValue({});

      await service.markAsRead(chatId, userId);

      expect(chatGateway.emitMessagesRead).toHaveBeenCalledWith(chatId, userId);
    });

    it('should NOT emit if participant check fails', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      await expect(service.markAsRead(chatId, userId)).rejects.toThrow(ForbiddenException);
      expect(chatGateway.emitMessagesRead).not.toHaveBeenCalled();
    });

    it('should still complete if emit throws (emit does not break API)', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.chatParticipant.update.mockResolvedValue({});
      chatGateway.emitMessagesRead.mockImplementation(() => {
        throw new Error('ws error');
      });

      await expect(service.markAsRead(chatId, userId)).resolves.toBeUndefined();
    });

    it('should rethrow unexpected DB errors from update', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(participant);
      prisma.chatParticipant.update.mockRejectedValue(new Error('db down'));

      await expect(service.markAsRead(chatId, userId)).rejects.toThrow('db down');
    });
  });

  // ── recoverExistingChat ───────────────────────────────────

  describe('recoverExistingChat (via createChat P2002)', () => {
    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(endUser);
      prisma.$transaction.mockRejectedValue(makePrismaError('P2002'));
    });

    it('should return the existing chat', async () => {
      prisma.chat.findUniqueOrThrow.mockResolvedValue(createdChat);
      prisma.business.findUniqueOrThrow.mockResolvedValue({ ownerUserId: ownerId });
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 0 });

      const result = await service.createChat(userId, businessId);

      expect(result).toEqual(createdChat);
    });

    it('should create participants with skipDuplicates', async () => {
      prisma.chat.findUniqueOrThrow.mockResolvedValue(createdChat);
      prisma.business.findUniqueOrThrow.mockResolvedValue({ ownerUserId: ownerId });
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 0 });

      await service.createChat(userId, businessId);

      expect(prisma.chatParticipant.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
    });

    it('should throw NotFoundException if chat disappeared after P2002', async () => {
      prisma.chat.findUniqueOrThrow.mockRejectedValue(makePrismaError('P2025'));

      await expect(service.createChat(userId, businessId)).rejects.toThrow(NotFoundException);
    });
  });
});
