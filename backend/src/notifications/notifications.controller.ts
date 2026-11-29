import { Controller, DefaultValuePipe, Get, HttpCode, Param, ParseBoolPipe, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminAuth, AdminPrincipal, CurrentAdmin } from '../common/auth.guards';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@AdminAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentAdmin() a: AdminPrincipal,
    @Query('unread', new DefaultValuePipe(false), ParseBoolPipe) unread: boolean,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
  ) {
    return this.notifications.list(a.organizationId, { unread, limit: Math.min(Math.max(limit, 1), 200), cursor });
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentAdmin() a: AdminPrincipal) {
    return this.notifications.markAllRead(a.organizationId);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(a.organizationId, id);
  }
}
