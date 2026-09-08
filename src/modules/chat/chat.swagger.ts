import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerCreateChat() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Create a chat. END_USER provides businessId; BUSINESS_OWNER provides targetUserId.',
    }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          businessId: { type: 'string', format: 'uuid', description: 'Required for END_USER' },
          targetUserId: {
            type: 'string',
            format: 'uuid',
            description: 'Required for BUSINESS_OWNER',
          },
        },
      },
    }),
    ApiCreatedResponse({ description: 'Chat created or existing chat returned' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Only end users and business owners can create chats' }),
    ApiNotFoundResponse({ description: 'Business or user not found' }),
  );
}

export function SwaggerSendMessage() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Send a message in a chat. Requires text, attachmentIds, or both.' }),
    ApiParam({ name: 'id', description: 'Chat ID' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string', maxLength: 2000, example: 'Hello!', nullable: true },
          attachmentIds: {
            type: 'array',
            items: { type: 'string', format: 'uuid' },
            maxItems: 10,
            description: 'File IDs obtained from POST /uploads/chat',
          },
        },
      },
    }),
    ApiCreatedResponse({ description: 'Message sent' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Not a participant | attachment ownership violation' }),
    ApiNotFoundResponse({ description: 'Chat not found | attachment not found' }),
    ApiBadRequestResponse({
      description:
        'Empty message | duplicate attachments | unsupported attachment type | exceeds limit',
    }),
  );
}

export function SwaggerGetMessages() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Get messages in a chat (cursor pagination, oldest-first)' }),
    ApiParam({ name: 'id', description: 'Chat ID' }),
    ApiQuery({
      name: 'cursorCreatedAt',
      required: false,
      description: 'ISO date of the oldest message from the previous page',
    }),
    ApiQuery({
      name: 'cursorId',
      required: false,
      description: 'ID of the oldest message from the previous page',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of messages per page (1–50, default 20)',
    }),
    ApiOkResponse({ description: 'Messages retrieved' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'You are not a participant of this chat' }),
  );
}

export function SwaggerGetChats() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Get chats for the current user (cursor pagination)' }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Base64-encoded cursor from previous page meta.nextCursor',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of chats per page (1–50, default 20)',
    }),
    ApiOkResponse({ description: 'Chats retrieved' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
  );
}

export function SwaggerEditMessage() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Edit a message (sender only)' }),
    ApiParam({ name: 'chatId', description: 'Chat ID' }),
    ApiParam({ name: 'messageId', description: 'Message ID' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string', minLength: 1, maxLength: 2000, example: 'Updated text' },
        },
        required: ['text'],
      },
    }),
    ApiOkResponse({ description: 'Message updated' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Not your message' }),
    ApiNotFoundResponse({ description: 'Message not found' }),
  );
}

export function SwaggerDeleteMessage() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Soft-delete a message (sender only)' }),
    ApiParam({ name: 'chatId', description: 'Chat ID' }),
    ApiParam({ name: 'messageId', description: 'Message ID' }),
    ApiOkResponse({ description: 'Message deleted' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Not your message' }),
    ApiNotFoundResponse({ description: 'Message not found' }),
  );
}

export function SwaggerMarkAsRead() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Mark specific messages as read' }),
    ApiParam({ name: 'id', description: 'Chat ID' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          messageIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        },
        required: ['messageIds'],
      },
    }),
    ApiOkResponse({ description: 'Messages marked as read' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'You are not a participant of this chat' }),
  );
}

export function SwaggerDeleteChatAttachment() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Delete a temporary chat attachment before it is sent in a message' }),
    ApiParam({ name: 'fileId', description: 'File ID returned from POST /uploads/chat' }),
    ApiOkResponse({ description: 'Attachment deleted' }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'You can only delete your own uploads' }),
    ApiNotFoundResponse({ description: 'Attachment not found' }),
    ApiBadRequestResponse({ description: 'Invalid attachment type' }),
    ApiConflictResponse({ description: 'Attachment already sent in a message' }),
  );
}

export function SwaggerUploadChatAttachment() {
  return applyDecorators(
    ApiTags('Chats'),
    ApiBearerAuth(),
    ApiConsumes('multipart/form-data'),
    ApiOperation({
      summary: 'Upload a chat attachment image (returns fileId for use in sendMessage)',
    }),
    ApiBody({
      schema: {
        type: 'object',
        required: ['chatId', 'file'],
        properties: {
          chatId: { type: 'string', format: 'uuid', example: 'uuid' },
          file: { type: 'string', format: 'binary' },
        },
      },
    }),
    ApiCreatedResponse({
      description:
        'Attachment uploaded. Returns fileId, url, mimeType, sizeBytes, originalName, type',
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'You are not a participant of this chat' }),
    ApiBadRequestResponse({
      description: 'file is required | unsupported type/extension | exceeds 15MB | invalid image',
    }),
  );
}
