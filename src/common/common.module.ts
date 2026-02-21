import { Global, Module } from '@nestjs/common';
import { EphemeralStateService } from './ephemeral-state.service';

@Global()
@Module({
  providers: [EphemeralStateService],
  exports: [EphemeralStateService]
})
export class CommonModule {}
