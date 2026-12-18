import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { WorkspacesController, InvitationsController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';
import { MembersService } from './members.service.js';
import { InvitationsService } from './invitations.service.js';

@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [WorkspacesController, InvitationsController],
  providers: [WorkspacesService, MembersService, InvitationsService],
})
export class WorkspacesModule {}
