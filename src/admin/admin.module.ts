import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminController } from './admin.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminGroupsService } from './admin-groups.service';
import { AclRulesModule } from './acl-rules.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Group, GroupSchema } from '../groups/schemas/group.schema';
import { AclRule, AclRuleSchema } from './schemas/acl-rule.schema';
import { StorageRedundancyRun, StorageRedundancyRunSchema } from './schemas/storage-redundancy-run.schema';
import { AdminMakeLogsService } from './admin-make-logs.service';
import { AdminErrorLogsService } from './admin-error-logs.service';
import { AdminStorageRedundancyService } from './admin-storage-redundancy.service';
import { VaultModule } from '../vault/vault.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Group.name, schema: GroupSchema },
      { name: AclRule.name, schema: AclRuleSchema },
      { name: StorageRedundancyRun.name, schema: StorageRedundancyRunSchema }
    ]),
    AclRulesModule,
    VaultModule
  ],
  controllers: [AdminController],
  providers: [
    AdminUsersService,
    AdminGroupsService,
    AdminMakeLogsService,
    AdminErrorLogsService,
    AdminStorageRedundancyService,
    AdminOnlyGuard
  ]
})
export class AdminModule {}
