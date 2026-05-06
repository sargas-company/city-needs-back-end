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

@WebSocketGateway({ cors: { origin: '*' } })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly prisma: PrismaService,
  ) {}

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
    this.logger.debug(`Client connected: ${client.id} (userId=${user.id})`);
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Client disconnected: ${client.id}`);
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
    @MessageBody() payload: { chatId: string },
  ): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      throw new WsException('Not authenticated');
    }

    const { chatId } = payload;

    const participant = await this.prisma.chatParticipant.findUnique({
      where: { chatId_userId: { chatId, userId } },
    });

    if (!participant) {
      throw new WsException('You are not a participant of this chat');
    }

    await this.prisma.chatParticipant.update({
      where: { chatId_userId: { chatId, userId } },
      data: { lastReadAt: new Date() },
    });

    this.emitMessagesRead(chatId, userId);
  }

  emitNewMessage(chatId: string, message: Message): void {
    this.server.to(chatId).emit('new_message', {
      roomId: chatId,
      message: {
        id: message.id,
        roomId: message.chatId,
        senderId: message.senderId,
        text: message.text,
        status: 'sent',
        createdAt: message.createdAt.toISOString(),
      },
    });
  }

  emitMessagesRead(chatId: string, userId: string): void {
    this.server.to(chatId).emit('messages_read', { roomId: chatId, userId });
  }
}
