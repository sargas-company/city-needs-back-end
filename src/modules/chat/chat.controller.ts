import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { ChatService } from './chat.service';
import {
  SwaggerCreateChat,
  SwaggerGetChats,
  SwaggerGetMessages,
  SwaggerMarkAsRead,
  SwaggerSendMessage,
} from './chat.swagger';
import { CreateChatDto } from './dto/create-chat.dto';
import { GetMessagesQueryDto } from './dto/get-messages-query.dto';
import { SendMessageDto } from './dto/send-message.dto';

@UseGuards(DbUserAuthGuard)
@Controller('chats')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @SwaggerCreateChat()
  @Post()
  async createChat(@CurrentUser() user: User, @Body() dto: CreateChatDto) {
    const data = await this.chatService.createChat(user.id, dto.businessId);
    return successResponse({ data, message: 'Chat created' });
  }

  @SwaggerSendMessage()
  @Post(':id/messages')
  async sendMessage(
    @Param('id') chatId: string,
    @CurrentUser() user: User,
    @Body() dto: SendMessageDto,
  ) {
    const data = await this.chatService.sendMessage(chatId, user.id, dto.text);
    return successResponse({ data, message: 'Message sent' });
  }

  @SwaggerGetMessages()
  @Get(':id/messages')
  async getMessages(
    @Param('id') chatId: string,
    @CurrentUser() user: User,
    @Query() query: GetMessagesQueryDto,
  ) {
    const cursor =
      query.cursorCreatedAt && query.cursorId
        ? { createdAt: query.cursorCreatedAt, id: query.cursorId }
        : undefined;

    const data = await this.chatService.getMessages(chatId, user.id, cursor, query.limit);
    return successResponse({ data, message: 'Messages retrieved' });
  }

  @SwaggerGetChats()
  @Get()
  async getChats(@CurrentUser() user: User) {
    const data = await this.chatService.getChats(user.id);
    return successResponse({ data, message: 'Chats retrieved' });
  }

  @SwaggerMarkAsRead()
  @Patch(':id/read')
  async markAsRead(@Param('id') chatId: string, @CurrentUser() user: User) {
    await this.chatService.markAsRead(chatId, user.id);
    return successResponse({ data: null, message: 'Chat marked as read' });
  }
}
