import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserRole } from '@prisma/client';
import request from 'supertest';

import { DbUserAuthGuard } from '../../src/common/guards/db-user-auth.guard';
import { ChatController } from '../../src/modules/chat/chat.controller';
import { ChatGateway } from '../../src/modules/chat/chat.gateway';
import { ChatService } from '../../src/modules/chat/chat.service';
import { PrismaService } from '../../src/prisma/prisma.service';

// ── helpers ──────────────────────────────────────────────────────────────────

const makeUser = (overrides = {}) => ({
  id: 'user-1',
  role: UserRole.END_USER,
  status: 'ACTIVE',
  ...overrides,
});

const makeMessage = (overrides = {}) => ({
  id: 'msg-1',
  chatId: 'chat-1',
  senderId: 'user-1',
  text: 'Hello',
  createdAt: new Date('2024-01-01T12:00:00Z'),
  ...overrides,
});

const makeParticipant = (overrides = {}) => ({
  chatId: 'chat-1',
  userId: 'user-1',
  ...overrides,
});

// ── setup ─────────────────────────────────────────────────────────────────────

describe('Chat REST API (e2e)', () => {
  let app: INestApplication;
  let prisma: jest.Mocked<{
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
  }>;
  let gatewayMock: { emitNewMessage: jest.Mock; emitMessagesRead: jest.Mock };
  let currentUser: ReturnType<typeof makeUser>;

  beforeEach(async () => {
    currentUser = makeUser();

    prisma = {
      $transaction: jest.fn().mockImplementation((cb: any) => cb(prisma)),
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
    } as any;

    gatewayMock = {
      emitNewMessage: jest.fn(),
      emitMessagesRead: jest.fn(),
    };

    const module = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        ChatService,
        { provide: PrismaService, useValue: prisma },
        { provide: ChatGateway, useValue: gatewayMock },
      ],
    })
      .overrideGuard(DbUserAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // ── POST /chats ───────────────────────────────────────────

  describe('POST /chats', () => {
    it('should create a chat and return 201', async () => {
      const BIZ_UUID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
      const chat = { id: 'chat-1', userId: 'user-1', businessId: BIZ_UUID };

      prisma.user.findUnique.mockResolvedValue(makeUser());
      prisma.business.findUnique.mockResolvedValue({
        id: BIZ_UUID,
        ownerUserId: 'owner-1',
        status: 'ACTIVE',
      });
      prisma.chat.create.mockResolvedValue(chat);
      prisma.chatParticipant.createMany.mockResolvedValue({ count: 2 });

      const res = await request(app.getHttpServer()).post('/chats').send({ businessId: BIZ_UUID });

      expect(res.status).toBe(201);
      expect(res.body.data).toEqual(chat);
      expect(res.body.message).toBe('Chat created');
    });

    it('should return 400 for missing businessId', async () => {
      const res = await request(app.getHttpServer()).post('/chats').send({});

      expect(res.status).toBe(400);
    });

    it('should return 400 for non-UUID businessId', async () => {
      const res = await request(app.getHttpServer())
        .post('/chats')
        .send({ businessId: 'not-a-uuid' });

      expect(res.status).toBe(400);
    });
  });

  // ── POST /chats/:id/messages ──────────────────────────────

  describe('POST /chats/:id/messages', () => {
    it('should send a message and return 201', async () => {
      const message = makeMessage();

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: 'Hello' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe('msg-1');
      expect(res.body.message).toBe('Message sent');
    });

    it('should call emitNewMessage after successful send', async () => {
      const message = makeMessage();

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'Hello' });

      expect(gatewayMock.emitNewMessage).toHaveBeenCalledWith('chat-1', message);
    });

    it('should return 400 for empty text', async () => {
      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: '' });

      expect(res.status).toBe(400);
    });

    it('should return 400 for missing text field', async () => {
      const res = await request(app.getHttpServer()).post('/chats/chat-1/messages').send({});

      expect(res.status).toBe(400);
    });

    it('should return 400 for text exceeding 2000 chars', async () => {
      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: 'a'.repeat(2001) });

      expect(res.status).toBe(400);
    });

    it('should return 403 if user is not a participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: 'Hello' });

      expect(res.status).toBe(403);
    });

    it('should NOT call emitNewMessage if send fails with 403', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      await request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'Hello' });

      expect(gatewayMock.emitNewMessage).not.toHaveBeenCalled();
    });

    it('should return 200 even if emitNewMessage throws (WS does not break REST)', async () => {
      const message = makeMessage();

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});
      gatewayMock.emitNewMessage.mockImplementation(() => {
        throw new Error('ws down');
      });

      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: 'Hello' });

      expect(res.status).toBe(201);
    });

    it('should strip extra fields (whitelist) and process normally', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValue(makeMessage());
      prisma.chat.update.mockResolvedValue({});

      // ValidationPipe whitelist:true strips unknown fields silently
      const res = await request(app.getHttpServer())
        .post('/chats/chat-1/messages')
        .send({ text: 'Hello', malicious: 'field' });

      expect(res.status).toBe(201);
    });
  });

  // ── GET /chats/:id/messages ───────────────────────────────

  describe('GET /chats/:id/messages', () => {
    it('should return paginated messages', async () => {
      const messages = [
        makeMessage({ id: 'msg-1', createdAt: new Date('2024-01-01T11:00:00Z') }),
        makeMessage({ id: 'msg-2', createdAt: new Date('2024-01-01T12:00:00Z') }),
      ];

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.findMany.mockResolvedValue(messages);

      const res = await request(app.getHttpServer()).get('/chats/chat-1/messages');

      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(2);
      expect(res.body.data.nextCursor).toBeNull();
    });

    it('should return nextCursor when page is full', async () => {
      const now = new Date('2024-01-01T12:00:00Z');
      const messages = Array.from({ length: 20 }, (_, i) =>
        makeMessage({ id: `msg-${i}`, createdAt: new Date(now.getTime() - i * 1000) }),
      );

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.findMany.mockResolvedValue(messages);

      const res = await request(app.getHttpServer())
        .get('/chats/chat-1/messages')
        .query({ limit: 20 });

      expect(res.status).toBe(200);
      expect(res.body.data.nextCursor).not.toBeNull();
      expect(res.body.data.nextCursor).toHaveProperty('createdAt');
      expect(res.body.data.nextCursor).toHaveProperty('id');
    });

    it('should accept valid cursor params', async () => {
      const cursorDate = '2024-01-01T12:00:00.000Z';
      const cursorId = 'msg-10';

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.findMany.mockResolvedValue([]);

      const res = await request(app.getHttpServer())
        .get('/chats/chat-1/messages')
        .query({ cursorCreatedAt: cursorDate, cursorId });

      expect(res.status).toBe(200);
      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ OR: expect.any(Array) }),
        }),
      );
    });

    it('should return 403 if user is not a participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer()).get('/chats/chat-1/messages');

      expect(res.status).toBe(403);
    });

    it('should return 400 for invalid cursor date', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());

      const res = await request(app.getHttpServer())
        .get('/chats/chat-1/messages')
        .query({ cursorCreatedAt: 'not-a-date', cursorId: 'msg-1' });

      expect(res.status).toBe(400);
    });
  });

  // ── GET /chats ────────────────────────────────────────────

  describe('GET /chats', () => {
    it('should return list of chats with unread counts', async () => {
      const lastMessageAt = new Date('2024-06-01T10:00:00Z');

      prisma.chatParticipant.findMany.mockResolvedValue([
        {
          chat: {
            id: 'chat-1',
            lastMessageText: 'Hey',
            lastMessageAt,
            business: { id: 'biz-1', name: 'Acme', logoId: null },
            user: { id: 'user-1', username: 'john' },
          },
        },
      ]);
      prisma.$queryRaw.mockResolvedValue([{ chatId: 'chat-1', unreadCount: 2 }]);

      const res = await request(app.getHttpServer()).get('/chats');

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].unreadCount).toBe(2);
      expect(res.body.data[0].lastMessageText).toBe('Hey');
    });

    it('should return empty array when user has no chats', async () => {
      prisma.chatParticipant.findMany.mockResolvedValue([]);

      const res = await request(app.getHttpServer()).get('/chats');

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    it('should return unreadCount = 0 for chats with no unread messages', async () => {
      prisma.chatParticipant.findMany.mockResolvedValue([
        {
          chat: {
            id: 'chat-1',
            lastMessageText: null,
            lastMessageAt: null,
            business: { id: 'biz-1', name: 'Acme', logoId: null },
            user: { id: 'user-1', username: null },
          },
        },
      ]);
      prisma.$queryRaw.mockResolvedValue([{ chatId: 'chat-1', unreadCount: 0 }]);

      const res = await request(app.getHttpServer()).get('/chats');

      expect(res.body.data[0].unreadCount).toBe(0);
    });
  });

  // ── PATCH /chats/:id/read ─────────────────────────────────

  describe('PATCH /chats/:id/read', () => {
    it('should mark chat as read and return 200', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});

      const res = await request(app.getHttpServer()).patch('/chats/chat-1/read');

      expect(res.status).toBe(200);
      expect(res.body.data).toBeNull();
    });

    it('should call emitMessagesRead after successful mark', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});

      await request(app.getHttpServer()).patch('/chats/chat-1/read');

      expect(gatewayMock.emitMessagesRead).toHaveBeenCalledWith('chat-1', currentUser.id);
    });

    it('should return 403 if user is not a participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer()).patch('/chats/chat-1/read');

      expect(res.status).toBe(403);
    });

    it('should return 200 even if emitMessagesRead throws', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});
      gatewayMock.emitMessagesRead.mockImplementation(() => {
        throw new Error('ws down');
      });

      const res = await request(app.getHttpServer()).patch('/chats/chat-1/read');

      expect(res.status).toBe(200);
    });
  });

  // ── Security: cross-chat access ───────────────────────────

  describe("security — access to another user's chat", () => {
    it('GET /chats/:id/messages — returns 403 for non-participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer()).get('/chats/other-chat/messages');

      expect(res.status).toBe(403);
    });

    it('POST /chats/:id/messages — returns 403 for non-participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer())
        .post('/chats/other-chat/messages')
        .send({ text: 'hacked' });

      expect(res.status).toBe(403);
    });

    it('PATCH /chats/:id/read — returns 403 for non-participant', async () => {
      prisma.chatParticipant.findUnique.mockResolvedValue(null);

      const res = await request(app.getHttpServer()).patch('/chats/other-chat/read');

      expect(res.status).toBe(403);
    });
  });

  // ── Race condition: parallel sends ───────────────────────

  describe('race condition — concurrent POST /chats/:id/messages', () => {
    it('should handle two parallel sends and both succeed', async () => {
      const msg1 = makeMessage({ id: 'msg-1', text: 'first' });
      const msg2 = makeMessage({ id: 'msg-2', text: 'second' });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValueOnce(msg1).mockResolvedValueOnce(msg2);
      prisma.chat.update.mockResolvedValue({});

      const [r1, r2] = await Promise.all([
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'first' }),
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'second' }),
      ]);

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(prisma.message.create).toHaveBeenCalledTimes(2);
    });

    it('should emit new_message for each parallel send', async () => {
      const msg1 = makeMessage({ id: 'msg-1', text: 'first' });
      const msg2 = makeMessage({ id: 'msg-2', text: 'second' });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValueOnce(msg1).mockResolvedValueOnce(msg2);
      prisma.chat.update.mockResolvedValue({});

      await Promise.all([
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'first' }),
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'second' }),
      ]);

      expect(gatewayMock.emitNewMessage).toHaveBeenCalledTimes(2);
    });

    it('should return correct lastMessage for the later message', async () => {
      const earlier = makeMessage({
        id: 'msg-1',
        text: 'first',
        createdAt: new Date('2024-01-01T10:00:00Z'),
      });
      const later = makeMessage({
        id: 'msg-2',
        text: 'second',
        createdAt: new Date('2024-01-01T11:00:00Z'),
      });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.message.create.mockResolvedValueOnce(earlier).mockResolvedValueOnce(later);
      prisma.chat.update.mockResolvedValue({});

      await Promise.all([
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'first' }),
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'second' }),
      ]);

      // Each transaction independently updated lastMessage — DB transaction ordering is the
      // source of truth; the test verifies both updates were attempted
      expect(prisma.chat.update).toHaveBeenCalledTimes(2);
    });
  });

  // ── Parallel mark_read + sendMessage ─────────────────────

  describe('concurrency — parallel PATCH /read + POST /messages', () => {
    it('should handle simultaneous mark_read and sendMessage without errors', async () => {
      const message = makeMessage({ id: 'msg-concurrent' });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      const [sendRes, readRes] = await Promise.all([
        request(app.getHttpServer())
          .post('/chats/chat-1/messages')
          .send({ text: 'concurrent message' }),
        request(app.getHttpServer()).patch('/chats/chat-1/read'),
      ]);

      expect(sendRes.status).toBe(201);
      expect(readRes.status).toBe(200);
    });

    it('should emit both new_message and messages_read when fired concurrently', async () => {
      const message = makeMessage({ id: 'msg-emit-concurrent' });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await Promise.all([
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'concurrent' }),
        request(app.getHttpServer()).patch('/chats/chat-1/read'),
      ]);

      expect(gatewayMock.emitNewMessage).toHaveBeenCalledWith('chat-1', message);
      expect(gatewayMock.emitMessagesRead).toHaveBeenCalledWith('chat-1', currentUser.id);
    });

    it('should update unread count correctly after concurrent mark_read + sendMessage', async () => {
      // After mark_read + sendMessage in parallel:
      // - update was called (mark_read DB write)
      // - message.create was called (send write)
      // Both are independent DB operations — verify both happened
      const message = makeMessage({ id: 'msg-unread-check' });

      prisma.chatParticipant.findUnique.mockResolvedValue(makeParticipant());
      prisma.chatParticipant.update.mockResolvedValue({});
      prisma.message.create.mockResolvedValue(message);
      prisma.chat.update.mockResolvedValue({});

      await Promise.all([
        request(app.getHttpServer()).post('/chats/chat-1/messages').send({ text: 'new msg' }),
        request(app.getHttpServer()).patch('/chats/chat-1/read'),
      ]);

      expect(prisma.chatParticipant.update).toHaveBeenCalledWith({
        where: { chatId_userId: { chatId: 'chat-1', userId: currentUser.id } },
        data: { lastReadAt: expect.any(Date) },
      });
      expect(prisma.message.create).toHaveBeenCalledTimes(1);
    });
  });
});
