import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { EphemeralStateService } from './ephemeral-state.service';
import { ErrorLogService } from './error-log.service';
import { ErrorLoggingFilter } from './error-logging.filter';
import { SecurityEventService } from './security-event.service';
import { SecurityEvent, SecurityEventSchema } from './schemas/security-event.schema';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: SecurityEvent.name, schema: SecurityEventSchema }])],
  providers: [
    EphemeralStateService,
    ErrorLogService,
    SecurityEventService,
    {
      provide: APP_FILTER,
      useClass: ErrorLoggingFilter
    }
  ],
  exports: [EphemeralStateService, ErrorLogService, SecurityEventService]
})
export class CommonModule {}
