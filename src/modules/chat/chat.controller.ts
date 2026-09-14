import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { User, UserRole } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { EffectiveRole } from 'src/common/decorators/effective-role.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { ChatService } from './chat.service';
import {
  SwaggerCreateChat,
  SwaggerDeleteMessage,
  SwaggerEditMessage,
  SwaggerGetChats,
  SwaggerGetMessages,
  SwaggerMarkAsRead,
  SwaggerSendMessage,
} from './chat.swagger';
import { CreateChatDto } from './dto/create-chat.dto';
import { EditMessageDto } from './dto/edit-message.dto';
import { GetChatsQueryDto } from './dto/get-chats-query.dto';
import { GetMessagesQueryDto } from './dto/get-messages-query.dto';
import { MarkAsReadDto } from './dto/mark-as-read.dto';
import { SendMessageDto } from './dto/send-message.dto';

@UseGuards(DbUserAuthGuard)
@Controller('chats')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @SwaggerCreateChat()
  @Post()
  async createChat(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole | null,
    @Body() dto: CreateChatDto,
  ) {
    const data = await this.chatService.createChat(user, dto, effectiveRole);
    return successResponse({ data, message: 'Chat created' });
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @SwaggerSendMessage()
  @Post(':id/messages')
  async sendMessage(
    @Param('id') chatId: string,
    @CurrentUser() user: User,
    @Body() dto: SendMessageDto,
  ) {
    const message = await this.chatService.sendMessage(
      chatId,
      user.id,
      dto.text,
      dto.attachmentIds ?? [],
    );
    const { chatId: _cid, ...rest } = message;
    return successResponse({ data: { ...rest, roomId: _cid }, message: 'Message sent' });
  }

  @SwaggerGetMessages()
  @Get(':id/messages')
  async getMessages(
    @Param('id') chatId: string,
    @CurrentUser() user: User,
    @Query() query: GetMessagesQueryDto,
  ) {
    let cursor: { createdAt: string; id: string } | undefined;
    if (query.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(query.cursor, 'base64').toString('utf-8')) as {
          createdAt: string;
          id: string;
        };
      } catch {
        throw new BadRequestException('Invalid cursor');
      }
    }

    const result = await this.chatService.getMessages(chatId, user.id, cursor, query.limit);
    return successResponse({
      data: result.data.map(({ chatId: cId, ...rest }) => ({ ...rest, roomId: cId })),
      meta: result.meta,
    });
  }

  @SwaggerGetChats()
  @Get()
  async getChats(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole | null,
    @Query() query: GetChatsQueryDto,
  ) {
    let cursor: { lastMessageAt: string | null; id: string } | undefined;
    if (query.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(query.cursor, 'base64').toString('utf-8')) as {
          lastMessageAt: string | null;
          id: string;
        };
      } catch {
        throw new BadRequestException('Invalid cursor');
      }
    }

    const result = await this.chatService.getChats(user, effectiveRole, cursor, query.limit);
    return successResponse(result);
  }

  @SwaggerEditMessage()
  @Patch(':chatId/messages/:messageId')
  async editMessage(
    @Param('chatId') chatId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: User,
    @Body() dto: EditMessageDto,
  ) {
    const message = await this.chatService.editMessage(chatId, messageId, user.id, dto.text);
    const { chatId: cId, ...rest } = message;
    return successResponse({ data: { ...rest, roomId: cId }, message: 'Message updated' });
  }

  @SwaggerDeleteMessage()
  @Delete(':chatId/messages/:messageId')
  async deleteMessage(
    @Param('chatId') chatId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: User,
  ) {
    await this.chatService.deleteMessage(chatId, messageId, user.id);
    return successResponse({ data: null, message: 'Message deleted' });
  }

  @SwaggerMarkAsRead()
  @Post(':id/read')
  async markAsRead(
    @Param('id') chatId: string,
    @CurrentUser() user: User,
    @Body() dto: MarkAsReadDto,
  ) {
    await this.chatService.markAsRead(chatId, user.id, dto.messageIds);
    return successResponse({ data: null, message: 'Chat marked as read' });
  }
}
