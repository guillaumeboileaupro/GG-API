import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../users/schemas/user.schema';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';
import { VaultEntry, VaultEntrySchema } from './schemas/vault-entry.schema';
import { VaultwardenBridgeService } from './vaultwarden-bridge.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: VaultEntry.name, schema: VaultEntrySchema },
      { name: User.name, schema: UserSchema }
    ])
  ],
  controllers: [VaultController],
  providers: [VaultService, VaultwardenBridgeService],
  exports: [VaultwardenBridgeService]
})
export class VaultModule {}
