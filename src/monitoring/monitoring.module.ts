import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MonitoringController } from './monitoring.controller';
import { MonitoringService } from './monitoring.service';
import { MonitoringConfig, MonitoringConfigSchema } from './schemas/monitoring-config.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: MonitoringConfig.name, schema: MonitoringConfigSchema }])
  ],
  controllers: [MonitoringController],
  providers: [MonitoringService]
})
export class MonitoringModule {}
