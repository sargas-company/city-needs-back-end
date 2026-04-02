import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, Socket } from 'socket.io-client';

import { FirebaseService } from '../../src/firebase/firebase.service';
import { ChatGateway } from '../../src/modules/chat/chat.gateway';
import { PrismaService } from '../../src/prisma/prisma.service';

// ── helpers ───────────────────────────────────────────────────────────────────

/** Resolves when the given socket event fires, rejects on timeout. */
function waitForEvent<T = unknown>(socket: Socket, event: string, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout: event "${event}" did not arrive in ${ms}ms`)),
      ms,
    );
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/** Creates a socket.io client connected to the /chat namespace. */
function buildSocket(port: number, token?: string): Socket {
  return io(`http://localhost:${port}/chat`, {
    auth: token !== undefined ? { token } : {},
    transports: ['websocket'],
    reconnection: false,
  });
}

/** Waits for the socket to complete the socket.io handshake (connect event). */
function waitForConnect(socket: Socket, ms = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket did not connect in time')), ms);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/** Waits for the socket to disconnect. */
function waitForDisconnect(socket: Socket, ms = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket did not disconnect in time')), ms);
    socket.once('disconnect', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Collects all events of a given name that arrive within `ms` milliseconds. */
function collectEvents<T = unknown>(socket: Socket, event: string, ms: number): Promise<T[]> {
  return new Promise((resolve) => {
    const items: T[] = [];
    const handler = (data: T) => items.push(data);
    socket.on(event, handler);
    setTimeout(() => {
      socket.off(event, handler);
      resolve(items);
    }, ms);
  });
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ── test doubles ─────────────────────────────────────────────────────────────

// Token → Firebase UID mapping
const TOKEN_USER_A = 'token-user-a';
const TOKEN_USER_B = 'token-user-b';
const TOKEN_INVALID = 'token-invalid';

const UID_A = 'uid-a';
const UID_B = 'uid-b';

const USER_A_ID = 'user-a-id';
const USER_B_ID = 'user-b-id';

const CHAT_ID = 'chat-42';

// ── describe ──────────────────────────────────────────────────────────────────

describe('ChatGateway (e2e WebSocket)', () => {
  let app: INestApplication;
  let port: number;
  let gateway: ChatGateway;

  let verifyIdTokenMock: jest.Mock;
  let prismaUserFindUnique: jest.Mock;
  let prismaParticipantFindUnique: jest.Mock;
  let prismaParticipantUpdate: jest.Mock;

  const sockets: Socket[] = [];

  const connect = async (token?: string): Promise<Socket> => {
    const s = buildSocket(port, token);
    sockets.push(s);
    await waitForConnect(s);
    return s;
  };

  beforeAll(async () => {
    verifyIdTokenMock = jest.fn().mockImplementation((token: string) => {
      if (token === TOKEN_USER_A) return Promise.resolve({ uid: UID_A });
      if (token === TOKEN_USER_B) return Promise.resolve({ uid: UID_B });
      return Promise.reject(new Error('invalid token'));
    });

    prismaUserFindUnique = jest
      .fn()
      .mockImplementation(({ where }: { where: { authExternalId: string } }) => {
        if (where.authExternalId === UID_A) return Promise.resolve({ id: USER_A_ID });
        if (where.authExternalId === UID_B) return Promise.resolve({ id: USER_B_ID });
        return Promise.resolve(null);
      });

    prismaParticipantFindUnique = jest.fn().mockResolvedValue({
      chatId: CHAT_ID,
      userId: USER_A_ID,
    });

    prismaParticipantUpdate = jest.fn().mockResolvedValue({});

    const module = await Test.createTestingModule({
      providers: [
        ChatGateway,
        {
          provide: FirebaseService,
          useValue: {
            getAuth: () => ({ verifyIdToken: verifyIdTokenMock }),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique: prismaUserFindUnique },
            chatParticipant: {
              findUnique: prismaParticipantFindUnique,
              update: prismaParticipantUpdate,
            },
          },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.listen(0);
    port = (app.getHttpServer().address() as { port: number }).port;
    gateway = module.get<ChatGateway>(ChatGateway);
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  });

  afterEach(() => {
    jest.clearAllMocks();

    // reset default mocks after each test
    verifyIdTokenMock.mockImplementation((token: string) => {
      if (token === TOKEN_USER_A) return Promise.resolve({ uid: UID_A });
      if (token === TOKEN_USER_B) return Promise.resolve({ uid: UID_B });
      return Promise.reject(new Error('invalid token'));
    });

    prismaUserFindUnique.mockImplementation(({ where }: { where: { authExternalId: string } }) => {
      if (where.authExternalId === UID_A) return Promise.resolve({ id: USER_A_ID });
      if (where.authExternalId === UID_B) return Promise.resolve({ id: USER_B_ID });
      return Promise.resolve(null);
    });

    prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });
    prismaParticipantUpdate.mockResolvedValue({});
  });

  // ── connection / authentication ───────────────────────────

  describe('connection — authentication', () => {
    it('should connect successfully with valid Firebase token', async () => {
      const socket = await connect(TOKEN_USER_A);

      expect(socket.connected).toBe(true);
      socket.disconnect();
    });

    it('should disconnect when no token is provided', async () => {
      const socket = buildSocket(port, undefined);
      sockets.push(socket);

      // socket.io connects, then server emits 'error' and disconnects
      const errorOrDisconnect = await Promise.race([
        waitForEvent(socket, 'error'),
        waitForDisconnect(socket),
      ]);

      expect(socket.connected).toBe(false);
      void errorOrDisconnect; // consumed
    });

    it('should disconnect when an invalid / expired token is provided', async () => {
      const socket = buildSocket(port, TOKEN_INVALID);
      sockets.push(socket);

      await Promise.race([waitForEvent(socket, 'error'), waitForDisconnect(socket)]);

      expect(socket.connected).toBe(false);
    });

    it('should emit error event with descriptive message when token is missing', async () => {
      const socket = buildSocket(port, undefined);
      sockets.push(socket);

      const err = await waitForEvent<{ message: string }>(socket, 'error');

      expect(err.message).toMatch(/token/i);
    });

    it('should emit error event when token is invalid', async () => {
      const socket = buildSocket(port, TOKEN_INVALID);
      sockets.push(socket);

      const err = await waitForEvent<{ message: string }>(socket, 'error');

      expect(err.message).toMatch(/token|invalid|expired/i);
    });

    it('should disconnect when Firebase UID is not in the database', async () => {
      verifyIdTokenMock.mockResolvedValue({ uid: 'uid-ghost' });
      // prismaUserFindUnique returns null for unknown UIDs

      const socket = buildSocket(port, 'any-token');
      sockets.push(socket);

      await Promise.race([waitForEvent(socket, 'error'), waitForDisconnect(socket)]);

      expect(socket.connected).toBe(false);
    });
  });

  // ── join_chat ─────────────────────────────────────────────

  describe('join_chat', () => {
    it('should join the room when user is a participant', async () => {
      const socket = await connect(TOKEN_USER_A);

      // No exception thrown = success. We verify the participant was queried.
      socket.emit('join_chat', { chatId: CHAT_ID });

      // Give the server a moment to process
      await new Promise((r) => setTimeout(r, 100));

      expect(prismaParticipantFindUnique).toHaveBeenCalledWith({
        where: { chatId_userId: { chatId: CHAT_ID, userId: USER_A_ID } },
      });

      socket.disconnect();
    });

    it('should receive new_message events after joining a room', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      const msgPromise = waitForEvent<{ id: string; text: string }>(socket, 'new_message');

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-99',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'Hi there',
        createdAt: new Date(),
      } as any);

      const received = await msgPromise;
      expect(received.id).toBe('msg-99');
      expect(received.text).toBe('Hi there');

      socket.disconnect();
    });

    it('should NOT receive messages for rooms not joined', async () => {
      const socket = await connect(TOKEN_USER_A);
      // intentionally NOT joining CHAT_ID

      let received = false;
      socket.on('new_message', () => {
        received = true;
      });

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-99',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'not for you',
        createdAt: new Date(),
      } as any);

      await new Promise((r) => setTimeout(r, 150));
      expect(received).toBe(false);

      socket.disconnect();
    });

    it('should be idempotent — joining the same room twice is a no-op', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));
      socket.emit('join_chat', { chatId: CHAT_ID }); // second join
      await new Promise((r) => setTimeout(r, 100));

      // Only one DB lookup because the second join short-circuits on rooms.has()
      expect(prismaParticipantFindUnique).toHaveBeenCalledTimes(1);

      socket.disconnect();
    });

    it('should throw WsException when user is not a participant', async () => {
      prismaParticipantFindUnique.mockResolvedValue(null);

      const socket = await connect(TOKEN_USER_A);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('join_chat', { chatId: 'foreign-chat' });

      const err = await errorPromise;
      expect(err.message).toMatch(/participant/i);

      socket.disconnect();
    });

    it('should throw WsException for missing chatId', async () => {
      const socket = await connect(TOKEN_USER_A);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('join_chat', {}); // no chatId

      const err = await errorPromise;
      expect(err.message).toMatch(/chatId/i);

      socket.disconnect();
    });

    it('should throw WsException for non-string chatId', async () => {
      const socket = await connect(TOKEN_USER_A);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('join_chat', { chatId: 12345 });

      const err = await errorPromise;
      expect(err.message).toMatch(/chatId/i);

      socket.disconnect();
    });

    it('should throw WsException for payload with null chatId', async () => {
      const socket = await connect(TOKEN_USER_A);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('join_chat', { chatId: null });

      const err = await errorPromise;
      expect(err.message).toMatch(/chatId/i);

      socket.disconnect();
    });

    it('should not crash the connection when payload is null', async () => {
      const socket = await connect(TOKEN_USER_A);

      // null payload causes server-side TypeError — connection must survive
      socket.emit('join_chat', null);
      await pause(200);

      expect(socket.connected).toBe(true);
      socket.disconnect();
    });

    it('should not crash the connection when payload is an empty object', async () => {
      const socket = await connect(TOKEN_USER_A);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('join_chat', {});

      const err = await errorPromise;
      // connection still alive after exception
      expect(socket.connected).toBe(true);
      expect(err.message).toMatch(/chatId/i);

      socket.disconnect();
    });

    it('should not deliver messages to socket that never called join_chat', async () => {
      const socket = await connect(TOKEN_USER_A);
      // deliberate: no join_chat call

      const received = await collectEvents<unknown>(socket, 'new_message', 200);

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-nojoin',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'invisible',
        createdAt: new Date(),
      } as any);

      await pause(150);
      expect(received).toHaveLength(0);

      socket.disconnect();
    });

    it('should not deliver messages emitted to a DIFFERENT room', async () => {
      const CHAT_OTHER = 'chat-other-999';

      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID }); // joined CHAT_ID, not CHAT_OTHER
      await pause(100);

      let received = false;
      socket.on('new_message', () => {
        received = true;
      });

      gateway.emitNewMessage(CHAT_OTHER, {
        id: 'msg-wrong-room',
        chatId: CHAT_OTHER,
        senderId: USER_B_ID,
        text: 'wrong room',
        createdAt: new Date(),
      } as any);

      await pause(150);
      expect(received).toBe(false);

      socket.disconnect();
    });
  });

  // ── mark_read ─────────────────────────────────────────────

  describe('mark_read', () => {
    it('should update lastReadAt and emit messages_read to the room', async () => {
      // Two clients for the same chat
      prismaParticipantFindUnique
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_A_ID }) // join for A
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_B_ID }) // join for B
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_A_ID }); // mark_read for A

      const socketA = await connect(TOKEN_USER_A);
      const socketB = await connect(TOKEN_USER_B);

      socketA.emit('join_chat', { chatId: CHAT_ID });
      socketB.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      const readPromise = waitForEvent<{ chatId: string; userId: string }>(
        socketB,
        'messages_read',
      );

      socketA.emit('mark_read', { chatId: CHAT_ID });

      const event = await readPromise;
      expect(event.chatId).toBe(CHAT_ID);
      expect(event.userId).toBe(USER_A_ID);

      socketA.disconnect();
      socketB.disconnect();
    });

    it('should call chatParticipant.update with correct args', async () => {
      prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });

      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      socket.emit('mark_read', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      expect(prismaParticipantUpdate).toHaveBeenCalledWith({
        where: { chatId_userId: { chatId: CHAT_ID, userId: USER_A_ID } },
        data: { lastReadAt: expect.any(Date) },
      });

      socket.disconnect();
    });

    it('should throw WsException when user is not a participant', async () => {
      // join succeeds, but mark_read participant check fails
      prismaParticipantFindUnique
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_A_ID }) // join
        .mockResolvedValueOnce(null); // mark_read check

      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const errorPromise = waitForEvent<{ message: string }>(socket, 'exception');
      socket.emit('mark_read', { chatId: CHAT_ID });

      const err = await errorPromise;
      expect(err.message).toMatch(/participant/i);
      expect(prismaParticipantUpdate).not.toHaveBeenCalled();

      socket.disconnect();
    });

    it('should be idempotent — double mark_read does not error and calls update twice', async () => {
      prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });

      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      socket.emit('mark_read', { chatId: CHAT_ID });
      socket.emit('mark_read', { chatId: CHAT_ID });
      await pause(300);

      expect(prismaParticipantUpdate).toHaveBeenCalledTimes(2);
      expect(socket.connected).toBe(true);

      socket.disconnect();
    });

    it('should keep connection alive when mark_read is called multiple times rapidly', async () => {
      prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });

      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      // fire 5 mark_reads without any delay
      for (let i = 0; i < 5; i++) {
        socket.emit('mark_read', { chatId: CHAT_ID });
      }
      await pause(400);

      expect(socket.connected).toBe(true);
      expect(prismaParticipantUpdate).toHaveBeenCalledTimes(5);

      socket.disconnect();
    });
  });

  // ── emitNewMessage (server → client) ─────────────────────

  describe('emitNewMessage', () => {
    it('should deliver new_message with ISO createdAt string', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      const msgPromise = waitForEvent<{
        id: string;
        chatId: string;
        senderId: string;
        text: string;
        createdAt: string;
      }>(socket, 'new_message');

      const now = new Date();
      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-iso',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'ISO check',
        createdAt: now,
      } as any);

      const received = await msgPromise;
      expect(received.createdAt).toBe(now.toISOString());
      expect(typeof received.createdAt).toBe('string');

      socket.disconnect();
    });

    it('should deliver all required fields', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const msgPromise = waitForEvent<Record<string, unknown>>(socket, 'new_message');

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-fields',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'fields test',
        createdAt: new Date(),
      } as any);

      const received = await msgPromise;
      expect(received).toHaveProperty('id');
      expect(received).toHaveProperty('chatId');
      expect(received).toHaveProperty('senderId');
      expect(received).toHaveProperty('text');
      expect(received).toHaveProperty('createdAt');

      socket.disconnect();
    });

    it('should deliver new_message to all 3 clients in the same room', async () => {
      // Three independent connections — TOKEN_USER_A used for all three since
      // participant mock returns a valid row for USER_A_ID regardless of connection count
      const TOKEN_USER_C = 'token-user-c';
      const UID_C = 'uid-c';
      const USER_C_ID = 'user-c-id';

      verifyIdTokenMock.mockImplementation((token: string) => {
        if (token === TOKEN_USER_A) return Promise.resolve({ uid: UID_A });
        if (token === TOKEN_USER_B) return Promise.resolve({ uid: UID_B });
        if (token === TOKEN_USER_C) return Promise.resolve({ uid: UID_C });
        return Promise.reject(new Error('invalid'));
      });

      prismaUserFindUnique.mockImplementation(
        ({ where }: { where: { authExternalId: string } }) => {
          if (where.authExternalId === UID_A) return Promise.resolve({ id: USER_A_ID });
          if (where.authExternalId === UID_B) return Promise.resolve({ id: USER_B_ID });
          if (where.authExternalId === UID_C) return Promise.resolve({ id: USER_C_ID });
          return Promise.resolve(null);
        },
      );

      prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });

      const [sA, sB, sC] = await Promise.all([
        connect(TOKEN_USER_A),
        connect(TOKEN_USER_B),
        connect(TOKEN_USER_C),
      ]);

      sA.emit('join_chat', { chatId: CHAT_ID });
      sB.emit('join_chat', { chatId: CHAT_ID });
      sC.emit('join_chat', { chatId: CHAT_ID });
      await pause(150);

      const [pA, pB, pC] = [
        waitForEvent<{ id: string }>(sA, 'new_message'),
        waitForEvent<{ id: string }>(sB, 'new_message'),
        waitForEvent<{ id: string }>(sC, 'new_message'),
      ];

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-broadcast',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'to all 3',
        createdAt: new Date(),
      } as any);

      const [evA, evB, evC] = await Promise.all([pA, pB, pC]);
      expect(evA.id).toBe('msg-broadcast');
      expect(evB.id).toBe('msg-broadcast');
      expect(evC.id).toBe('msg-broadcast');

      sA.disconnect();
      sB.disconnect();
      sC.disconnect();
    });
  });

  // ── reconnect flow ────────────────────────────────────────

  describe('reconnect flow', () => {
    it('should receive new_message after disconnect and manual rejoin', async () => {
      // First connection + join
      const socket1 = await connect(TOKEN_USER_A);
      socket1.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      // Register listener BEFORE disconnect to avoid race with synchronous emit
      const disconnected1 = waitForDisconnect(socket1);
      socket1.disconnect();
      await disconnected1;

      // Reconnect with same token (simulates client reconnect)
      const socket2 = await connect(TOKEN_USER_A);
      socket2.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const msgPromise = waitForEvent<{ id: string }>(socket2, 'new_message');

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-after-reconnect',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'welcome back',
        createdAt: new Date(),
      } as any);

      const received = await msgPromise;
      expect(received.id).toBe('msg-after-reconnect');

      socket2.disconnect();
    });

    it('should NOT receive messages after disconnect before rejoin', async () => {
      const socket1 = await connect(TOKEN_USER_A);
      socket1.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const disconnected1 = waitForDisconnect(socket1);
      socket1.disconnect();
      await disconnected1;

      // Reconnect but intentionally do NOT re-join
      const socket2 = await connect(TOKEN_USER_A);
      // no join_chat

      let received = false;
      socket2.on('new_message', () => {
        received = true;
      });

      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-no-rejoin',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'should not arrive',
        createdAt: new Date(),
      } as any);

      await pause(200);
      expect(received).toBe(false);

      socket2.disconnect();
    });
  });

  // ── burst messages ────────────────────────────────────────

  describe('burst messages', () => {
    it('should deliver all 20 messages in order', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const BURST = 20;
      const collected = collectEvents<{ id: string; seq: number }>(socket, 'new_message', 1000);

      for (let i = 0; i < BURST; i++) {
        gateway.emitNewMessage(CHAT_ID, {
          id: `burst-${i}`,
          chatId: CHAT_ID,
          senderId: USER_B_ID,
          text: `message ${i}`,
          createdAt: new Date(Date.now() + i),
          seq: i,
        } as any);
      }

      const events = await collected;
      expect(events).toHaveLength(BURST);
      // verify delivery order matches emission order
      events.forEach((ev, idx) => {
        expect(ev.id).toBe(`burst-${idx}`);
      });

      socket.disconnect();
    });

    it('should deliver all 50 messages without dropping any', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const BURST = 50;
      const collected = collectEvents<{ id: string }>(socket, 'new_message', 2000);

      for (let i = 0; i < BURST; i++) {
        gateway.emitNewMessage(CHAT_ID, {
          id: `burst50-${i}`,
          chatId: CHAT_ID,
          senderId: USER_B_ID,
          text: `msg ${i}`,
          createdAt: new Date(Date.now() + i),
        } as any);
      }

      const events = await collected;
      expect(events).toHaveLength(BURST);
      const ids = new Set(events.map((e) => e.id));
      expect(ids.size).toBe(BURST); // no duplicates

      socket.disconnect();
    }, 10000);
  });

  // ── concurrency ───────────────────────────────────────────

  describe('concurrency', () => {
    it('should handle parallel mark_read and new_message without errors', async () => {
      prismaParticipantFindUnique.mockResolvedValue({ chatId: CHAT_ID, userId: USER_A_ID });

      const socketA = await connect(TOKEN_USER_A);
      const socketB = await connect(TOKEN_USER_B);

      socketA.emit('join_chat', { chatId: CHAT_ID });
      socketB.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const msgPromise = waitForEvent<{ id: string }>(socketA, 'new_message');
      const readPromise = waitForEvent<{ chatId: string }>(socketB, 'messages_read');

      // fire both simultaneously
      socketB.emit('mark_read', { chatId: CHAT_ID });
      gateway.emitNewMessage(CHAT_ID, {
        id: 'msg-concurrent',
        chatId: CHAT_ID,
        senderId: USER_A_ID,
        text: 'concurrent',
        createdAt: new Date(),
      } as any);

      const [msgEvent, readEvent] = await Promise.all([msgPromise, readPromise]);

      expect(msgEvent.id).toBe('msg-concurrent');
      expect(readEvent.chatId).toBe(CHAT_ID);
      expect(socketA.connected).toBe(true);
      expect(socketB.connected).toBe(true);

      socketA.disconnect();
      socketB.disconnect();
    });

    it('should handle very fast double send — both messages arrive', async () => {
      const socket = await connect(TOKEN_USER_A);
      socket.emit('join_chat', { chatId: CHAT_ID });
      await pause(100);

      const collected = collectEvents<{ id: string }>(socket, 'new_message', 500);

      // fire two emits back-to-back without any await
      gateway.emitNewMessage(CHAT_ID, {
        id: 'fast-1',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'first',
        createdAt: new Date(1000),
      } as any);
      gateway.emitNewMessage(CHAT_ID, {
        id: 'fast-2',
        chatId: CHAT_ID,
        senderId: USER_B_ID,
        text: 'second',
        createdAt: new Date(2000),
      } as any);

      const events = await collected;
      expect(events).toHaveLength(2);
      expect(events.map((e) => e.id)).toEqual(['fast-1', 'fast-2']);

      socket.disconnect();
    });
  });

  // ── emitMessagesRead (server → client) ───────────────────

  describe('emitMessagesRead', () => {
    it('should deliver messages_read to all clients in the room', async () => {
      prismaParticipantFindUnique
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_A_ID })
        .mockResolvedValueOnce({ chatId: CHAT_ID, userId: USER_B_ID });

      const socketA = await connect(TOKEN_USER_A);
      const socketB = await connect(TOKEN_USER_B);

      socketA.emit('join_chat', { chatId: CHAT_ID });
      socketB.emit('join_chat', { chatId: CHAT_ID });
      await new Promise((r) => setTimeout(r, 100));

      const promiseA = waitForEvent<{ chatId: string; userId: string }>(socketA, 'messages_read');
      const promiseB = waitForEvent<{ chatId: string; userId: string }>(socketB, 'messages_read');

      gateway.emitMessagesRead(CHAT_ID, USER_A_ID);

      const [evA, evB] = await Promise.all([promiseA, promiseB]);

      expect(evA).toEqual({ chatId: CHAT_ID, userId: USER_A_ID });
      expect(evB).toEqual({ chatId: CHAT_ID, userId: USER_A_ID });

      socketA.disconnect();
      socketB.disconnect();
    });
  });
});
