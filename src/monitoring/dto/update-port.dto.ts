import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { MonitoringPortProtocol, MonitoringPortScope } from '../schemas/monitoring-config.schema';

export class UpdateMonitoringPortDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @IsIn(['TCP', 'UDP'])
  protocol?: MonitoringPortProtocol;

  @IsOptional()
  @IsBoolean()
  open?: boolean;

  @IsOptional()
  @IsIn(['LAN', 'WAN'])
  scope?: MonitoringPortScope;
}
