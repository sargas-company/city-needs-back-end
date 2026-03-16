import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { SavesService } from './saves.service';
import { SwaggerToggleSave } from './saves.swagger';

@ApiTags('Reel Saves')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('reels')
export class SavesController {
  constructor(private readonly savesService: SavesService) {}

  @Post(':id/save')
  @SwaggerToggleSave()
  async toggleSave(@CurrentUser() user: User, @Param('id') reelId: string) {
    const result = await this.savesService.toggleSave(user.id, reelId);

    return successResponse({
      data: result,
      message: result.saved ? 'Reel saved' : 'Reel unsaved',
    });
  }
}
