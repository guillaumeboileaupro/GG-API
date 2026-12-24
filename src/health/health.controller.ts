import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/public.decorator';

@ApiTags('health')
@Controller('health')
@Public()
export class HealthController {
  @Get()
  @ApiOperation({ summary: 'Liveness check', description: 'Unauthenticated endpoint used by container healthchecks and uptime monitors.' })
  @ApiResponse({ status: 200, description: 'Service is up.' })
  getHealth() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }
}
