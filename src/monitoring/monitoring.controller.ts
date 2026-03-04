import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MonitoringService } from './monitoring.service';
import { UpdateMonitoringPortDto } from './dto/update-port.dto';

@ApiTags('Monitoring')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('monitoring')
export class MonitoringController {
  constructor(private readonly monitoring: MonitoringService) {}

  @Get('summary')
  async summary() {
    return this.monitoring.getSummary();
  }

  @Get('disks')
  async disks() {
    return this.monitoring.getDisks();
  }

  @Get('network')
  async network() {
    return this.monitoring.getNetwork();
  }

  @Get('health')
  async health() {
    return this.monitoring.getHealth();
  }

  @Get('processes')
  async processes() {
    return this.monitoring.getProcesses();
  }

  @Get('filesystems')
  async filesystems() {
    return this.monitoring.getFilesystems();
  }

  @Patch('ports/:id')
  async updatePort(@Param('id') id: string, @Body() dto: UpdateMonitoringPortDto) {
    return this.monitoring.updatePort(id, dto);
  }
}
