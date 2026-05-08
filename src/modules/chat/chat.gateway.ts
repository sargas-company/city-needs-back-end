import { Logger } from '@nestjs/common';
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
import { PrismaService } from 'src/prisma/prisma.service';

import { MessagePayload } from './chat.types';

@WebSocketGateway({ cors: { origin: '*' } })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  // userId → set of active socketIds (supports multiple tabs/devices)
  private readonly onlineUsers = new Map<string, Set<string>>();

  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly prisma: PrismaService,
  ) {}

  isOnline(userId: string): boolean {
    const sockets = this.onlineUsers.get(userId);
    return !!sockets && sockets.size > 0;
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

      const chatRows = await this.prisma.chatParticipant.findMany({
        where: { userId: user.id },
        select: {
          chatId: true,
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

      const chatIds = chatRows.map((r) => r.chatId);
      client.data.chatIds = chatIds;

      await Promise.all(chatIds.map((id) => client.join(id)));

      if (!this.onlineUsers.has(user.id)) {
        this.onlineUsers.set(user.id, new Set());
      }
      this.onlineUsers.get(user.id)!.add(client.id);

      for (const chatId of chatIds) {
        this.server.to(chatId).emit('user_online', { userId: user.id, isOnline: true });
      }

      const partnerIds = new Set<string>();
      for (const row of chatRows) {
        for (const p of row.chat.participants) {
          partnerIds.add(p.userId);
        }
      }

      for (const partnerId of partnerIds) {
        client.emit('user_online', { userId: partnerId, isOnline: this.isOnline(partnerId) });
      }

      // Auto-join all existing chat rooms so realtime events are delivered
      // without requiring an explicit join_room call for each chat.
      await client.join(chatIds);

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
      const sockets = this.onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) {
          this.onlineUsers.delete(userId);
          const chatIds = (client.data.chatIds as string[]) ?? [];
          for (const chatId of chatIds) {
            this.server.to(chatId).emit('user_online', { userId, isOnline: false });
          }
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

    const chatId = payload.roomId;

    if (!chatId || typeof chatId !== 'string') {
      throw new WsException('roomId is required');
    }

    if (client.rooms.has(chatId)) return;

    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new WsException('You are not a participant of this chat');
    }

    await client.join(chatId);
    this.logger.debug(`User ${userId} joined room ${chatId}`);
  }

  @SubscribeMessage('mark_read')
  async handleMarkRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { chatId: string; messageIds: string[] },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      throw new WsException('Not authenticated');
    }

    const { chatId, messageIds } = payload;

    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new WsException('You are not a participant of this chat');
    }

    // Mirror HTTP markAsRead semantics: advance lastReadAt to the latest
    // createdAt among the supplied messageIds (messages must belong to this chat).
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

    this.emitMessagesRead(chatId, userId);
  }

  emitNewMessage(chatId: string, payload: MessagePayload): void {
    this.server.to(chatId).emit('new_message', {
      roomId: chatId,
      message: { ...payload, createdAt: payload.createdAt.toISOString() },
    });
  }

  emitMessagesRead(chatId: string, userId: string): void {
    // messages_read events are intentionally idempotent.
    // Clients should safely handle duplicate read notifications.
    this.server.to(chatId).emit('messages_read', { roomId: chatId, userId });
  }

  emitMessageUpdated(chatId: string, message: Message): void {
    this.server.to(chatId).emit('message_updated', {
      roomId: chatId,
      messageId: message.id,
      text: message.text,
      isEdited: message.isEdited,
      updatedAt: message.updatedAt.toISOString(),
    });
  }

  emitMessageDeleted(chatId: string, messageId: string): void {
    this.server.to(chatId).emit('message_deleted', {
      roomId: chatId,
      messageId,
      isDeleted: true,
    });
  }
}
