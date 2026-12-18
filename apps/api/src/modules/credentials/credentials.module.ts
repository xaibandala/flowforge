import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogController } from './catalog.controller.js';
import { CredentialsController } from './credentials.controller.js';
import { CredentialsService } from './credentials.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CredentialsController, CatalogController],
  providers: [CredentialsService],
  exports: [CredentialsService],
})
export class CredentialsModule {}
