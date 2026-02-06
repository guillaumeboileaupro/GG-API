import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AclRule, AclRuleSchema } from './schemas/acl-rule.schema';
import { AclRulesService } from './acl-rules.service';
import { User, UserSchema } from '../users/schemas/user.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AclRule.name, schema: AclRuleSchema },
      { name: User.name, schema: UserSchema }
    ])
  ],
  providers: [AclRulesService],
  exports: [AclRulesService]
})
export class AclRulesModule {}
