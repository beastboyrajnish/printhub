import {
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('notifications')
@UseGuards(AuthGuard, RolesGuard)
@Roles('shopkeeper', 'staff')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: JwtUserPayload,
    @Query('unreadOnly') unreadOnly?: string,
  ) {
    return this.notifications.listForShop(
      user.shopId!,
      unreadOnly === 'true',
    );
  }

  @Patch(':id/read')
  markRead(@CurrentUser() user: JwtUserPayload, @Param('id') id: string) {
    return this.notifications.markRead(user.shopId!, id);
  }

  @Patch('read-all')
  markAllRead(@CurrentUser() user: JwtUserPayload) {
    return this.notifications.markAllRead(user.shopId!);
  }

  @Delete(':id')
  deleteOne(@CurrentUser() user: JwtUserPayload, @Param('id') id: string) {
    return this.notifications.deleteOne(user.shopId!, id);
  }

  @Delete()
  clearNotifications(
    @CurrentUser() user: JwtUserPayload,
    @Query('scope') scope?: 'old' | 'all',
  ) {
    return this.notifications.clearForShop(user.shopId!, scope === 'all' ? 'all' : 'old');
  }
}
