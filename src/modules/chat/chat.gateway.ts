import { ForbiddenException, Inject, Logger, forwardRef } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Message } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { FirebaseService } from 'src/firebase/firebase.service';
import {
  NOTIFICATION_CREATED_EVENT,
  type NotificationCreatedPayload,
} from 'src/modules/notifications/notification.events';
import { PrismaService } from 'src/prisma/prisma.service';

import { ChatService } from './chat.service';
import { MessagePayload } from './chat.types';

// Two room families with different meanings:
//   `user:<userId>` — the user's mailbox. Every socket joins it on connect, so
//     event delivery never depends on when a chat was created. All chat events
//     are addressed to the participants' mailboxes.
//   `<chatId>`      — who currently has that chat screen open (join_room /
//     leave_room). Drives typing indicators and push suppression only.
const userRoom = (userId: string): string => `user:${userId}`;

// A reconnecting socket loses its rooms and the clients do not re-issue
// join_room, so an open chat screen would silently stop being "open" after a
// network blip. Remember the chats a user had open for a short window and
// restore them on the next connect.
const OPEN_CHAT_RESTORE_TTL_MS = 60_000;

@WebSocketGateway({ cors: { origin: '*' } })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  // userId → set of active socketIds (supports multiple tabs/devices)
  private readonly onlineUsers = new Map<string, Set<string>>();

  // userId → chat rooms open at disconnect, valid until expiresAt
  private readonly recentOpenChats = new Map<string, { chatIds: Set<string>; expiresAt: number }>();

  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly prisma: PrismaService,
    // Circular by design: the service emits through the gateway, the gateway
    // delegates its DB-mutating handlers to the service.
    @Inject(forwardRef(() => ChatService))
    private readonly chatService: ChatService,
  ) {}

  isOnline(userId: string): boolean {
    const sockets = this.onlineUsers.get(userId);
    return !!sockets && sockets.size > 0;
  }

  // True while at least one of the user's sockets has this chat screen open.
  async isViewingChat(userId: string, chatId: string): Promise<boolean> {
    const sockets = await this.server.in(chatId).fetchSockets();
    return sockets.some((socket) => socket.data.userId === userId);
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token as string | undefined;

    if (!token) {
      client.emit('error', { message: 'Authorization token is missing' });
      client.disconnect(true);
      return;
    }

    let uid: string;
    try {
      const decoded = await this.firebaseService.getAuth().verifyIdToken(token, true);
      uid = decoded.uid;
    } catch {
      client.emit('error', { message: 'Invalid or expired Firebase token' });
      client.disconnect(true);
      return;
    }

    try {
      const user = await this.prisma.user.findUnique({
        where: { authExternalId: uid },
        select: { id: true },
      });

      if (!user) {
        client.emit('error', { message: 'User not found' });
        client.disconnect(true);
        return;
      }

      client.data.userId = user.id;
      client.data.openChatIds = new Set<string>();

      // The mailbox is the only room required for delivery. Chat rooms are
      // joined on demand, so chats created after this connection still work.
      await client.join(userRoom(user.id));

      await this.restoreOpenChats(client, user.id);

      const chatRows = await this.prisma.chatParticipant.findMany({
        where: { userId: user.id },
        select: {
          chat: {
            select: {
              participants: {
                where: { userId: { not: user.id } },
                select: { userId: true },
              },
            },
          },
        },
      });

      const partnerIds = [
        ...new Set(chatRows.flatMap((row) => row.chat.participants.map((p) => p.userId))),
      ];
      client.data.partnerIds = partnerIds;

      if (!this.onlineUsers.has(user.id)) {
        this.onlineUsers.set(user.id, new Set());
      }
      this.onlineUsers.get(user.id)!.add(client.id);

      this.emitToUsers(partnerIds, 'user_online', { userId: user.id, isOnline: true });

      for (const partnerId of partnerIds) {
        client.emit('user_online', { userId: partnerId, isOnline: this.isOnline(partnerId) });
      }

      this.logger.debug(`Client connected: ${client.id} (userId=${user.id})`);
    } catch (err) {
      this.logger.error(`DB error during WS connection for client ${client.id}`, err);
      client.emit('error', { message: 'Internal server error' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const userId = client.data.userId as string | undefined;

    if (userId) {
      this.rememberOpenChats(userId, client.data.openChatIds as Set<string> | undefined);

      const sockets = this.onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) {
          this.onlineUsers.delete(userId);
          const partnerIds = (client.data.partnerIds as string[]) ?? [];
          this.emitToUsers(partnerIds, 'user_online', { userId, isOnline: false });
        }
      }
    }

    this.logger.debug(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('typing')
  async handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomId: string; isTyping: boolean },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) throw new WsException('Not authenticated');

    const { roomId, isTyping } = payload;

    if (!roomId || typeof roomId !== 'string') {
      throw new WsException('roomId is required');
    }

    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId: roomId, userId } },
    });

    if (!participant) {
      throw new WsException('You are not a participant of this chat');
    }

    client.to(roomId).emit('user_typing', { roomId, userId, isTyping });
  }

  @SubscribeMessage('join_room')
  async handleJoinChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomId: string },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      throw new WsException('Not authenticated');
    }

    const chatId = payload?.roomId;

    if (!chatId || typeof chatId !== 'string') {
      throw new WsException('roomId is required');
    }

    const openChatIds = client.data.openChatIds as Set<string> | undefined;

    if (client.rooms.has(chatId)) {
      openChatIds?.add(chatId);
      return;
    }

    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new WsException('You are not a participant of this chat');
    }

    await client.join(chatId);
    openChatIds?.add(chatId);
    this.logger.debug(`User ${userId} joined room ${chatId}`);
  }

  @SubscribeMessage('leave_room')
  async handleLeaveChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomId: string },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      throw new WsException('Not authenticated');
    }

    const chatId = payload?.roomId;

    if (!chatId || typeof chatId !== 'string') {
      throw new WsException('roomId is required');
    }

    // Leaving needs no participation check — a socket may always drop a room.
    // The mailbox room is off-limits: it is what delivery depends on.
    if (chatId === userRoom(userId)) {
      throw new WsException('Cannot leave the personal room');
    }

    await client.leave(chatId);
    (client.data.openChatIds as Set<string> | undefined)?.delete(chatId);
    this.logger.debug(`User ${userId} left room ${chatId}`);
  }

  @SubscribeMessage('mark_read')
  async handleMarkRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomId?: string; chatId?: string; messageIds?: string[] },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      throw new WsException('Not authenticated');
    }

    // Clients speak `roomId` on every other event and send it here too;
    // `chatId` stays accepted for callers written against the old signature.
    const chatId = payload?.roomId ?? payload?.chatId;
    const messageIds = payload?.messageIds;

    if (!chatId || typeof chatId !== 'string') {
      throw new WsException('roomId is required');
    }

    // A missing list must never widen the watermark: an undefined `in` filter
    // would match every message in the chat.
    const ids = Array.isArray(messageIds) ? messageIds : [];

    try {
      await this.chatService.markAsRead(chatId, userId, ids);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw new WsException('You are not a participant of this chat');
      }
      throw error;
    }
  }

  emitNewMessage(chatId: string, payload: MessagePayload, recipientIds: string[]): void {
    this.emitToUsers(recipientIds, 'new_message', {
      roomId: chatId,
      message: { ...payload, createdAt: payload.createdAt.toISOString() },
    });
  }

  // `lastReadAt` is the authoritative watermark — everything the reader did not
  // send with an earlier createdAt is read. `messageIds` is the bounded list of
  // messages this particular advance flipped, for clients that patch per id.
  emitMessagesRead(
    chatId: string,
    read: { userId: string; messageIds: string[]; lastReadAt: Date },
    recipientIds: string[],
  ): void {
    // messages_read events are intentionally idempotent.
    // Clients should safely handle duplicate read notifications.
    this.emitToUsers(recipientIds, 'messages_read', {
      roomId: chatId,
      userId: read.userId,
      messageIds: read.messageIds,
      lastReadAt: read.lastReadAt.toISOString(),
    });
  }

  emitMessageUpdated(chatId: string, message: Message, recipientIds: string[]): void {
    this.emitToUsers(recipientIds, 'message_updated', {
      roomId: chatId,
      messageId: message.id,
      text: message.text,
      isEdited: message.isEdited,
      updatedAt: message.updatedAt.toISOString(),
    });
  }

  emitMessageDeleted(chatId: string, messageId: string, recipientIds: string[]): void {
    this.emitToUsers(recipientIds, 'message_deleted', {
      roomId: chatId,
      messageId,
      isDeleted: true,
    });
  }

  /**
   * Notifications are not chat, but the mailbox rooms are defined here and every authenticated
   * socket already sits in its own — so this gateway is the one place that can reach a user
   * wherever they are in the app.
   *
   * Carries no unread count on purpose: the client re-reads `/notifications/unread-count`, the
   * same call the push handler makes, which keeps one source of truth for the number and makes
   * a duplicated or out-of-order event harmless. A user with no open socket simply misses it —
   * the push, and the focus refetch behind it, still cover that case.
   */
  @OnEvent(NOTIFICATION_CREATED_EVENT)
  handleNotificationCreated(payload: NotificationCreatedPayload): void {
    try {
      this.emitToUsers([payload.userId], 'notification_created', {
        notificationId: payload.notificationId,
        type: payload.type,
      });
    } catch (error) {
      this.logger.error(
        `Failed to broadcast notification ${payload.notificationId} to user ${payload.userId}`,
        error,
      );
    }
  }

  // socket.io de-duplicates recipients across the listed rooms, so a user with
  // several sockets still receives the event exactly once per socket.
  private emitToUsers(userIds: string[], event: string, payload: unknown): void {
    if (userIds.length === 0) return;
    this.server.to(userIds.map(userRoom)).emit(event, payload);
  }

  private rememberOpenChats(userId: string, chatIds: Set<string> | undefined): void {
    if (!chatIds || chatIds.size === 0) return;

    // Users who never reconnect would otherwise linger in the map.
    const now = Date.now();
    for (const [key, entry] of this.recentOpenChats) {
      if (entry.expiresAt <= now) this.recentOpenChats.delete(key);
    }

    const existing = this.recentOpenChats.get(userId);
    const merged =
      existing && existing.expiresAt > Date.now() ? existing.chatIds : new Set<string>();
    for (const chatId of chatIds) merged.add(chatId);

    this.recentOpenChats.set(userId, {
      chatIds: merged,
      expiresAt: Date.now() + OPEN_CHAT_RESTORE_TTL_MS,
    });
  }

  private async restoreOpenChats(client: Socket, userId: string): Promise<void> {
    const remembered = this.recentOpenChats.get(userId);
    this.recentOpenChats.delete(userId);

    if (!remembered || remembered.expiresAt <= Date.now() || remembered.chatIds.size === 0) return;

    // Re-check participation: the join that produced these ids may have been
    // authorized before the user was removed from the chat.
    const participants = await this.prisma.chatParticipant.findMany({
      where: { userId, chatId: { in: [...remembered.chatIds] } },
      select: { chatId: true },
    });

    if (participants.length === 0) return;

    const chatIds = participants.map((p) => p.chatId);
    await client.join(chatIds);
    client.data.openChatIds = new Set(chatIds);
    this.logger.debug(`Restored ${chatIds.length} open chat room(s) for user ${userId}`);
  }
}
