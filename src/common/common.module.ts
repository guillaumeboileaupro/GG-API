import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { EphemeralStateService } from './ephemeral-state.service';
import { ErrorLogService } from './error-log.service';
import { ErrorLoggingFilter } from './error-logging.filter';

@Global()
@Module({
  providers: [
    EphemeralStateService,
    ErrorLogService,
    {
      provide: APP_FILTER,
      useClass: ErrorLoggingFilter
    }
  ],
  exports: [EphemeralStateService, ErrorLogService]
})
export class CommonModule {}
