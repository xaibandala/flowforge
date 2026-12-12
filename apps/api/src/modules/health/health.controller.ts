import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthStatus } from '@flowforge/shared-types';
import type { Response } from 'express';
import { Public } from '../../common/auth/auth-user.js';
import { SkipThrottle } from '@nestjs/throttler';
import { HealthService } from './health.service.js';

/** Health endpoints live outside /api/v1 and are used by Docker health checks. */
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Process is running' })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'MySQL and Redis are reachable (503 otherwise)' })
  async ready(@Res({ passthrough: true }) response: Response): Promise<HealthStatus> {
    const result = await this.health.readiness();
    if (result.status !== 'ok') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
