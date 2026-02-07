import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type AclRuleDocument = AclRule & Document;

@Schema({ timestamps: true, collection: 'acl_rules' })
export class AclRule {
  @Prop({ required: true, enum: ['nas', 'ftp', 'local', 'module'] })
  targetType!: 'nas' | 'ftp' | 'local' | 'module';

  @Prop({ type: String, default: null })
  targetId?: string | null;

  @Prop({ required: true, enum: ['group', 'user'] })
  subjectType!: 'group' | 'user';

  @Prop({ required: true })
  subjectId!: string;

  @Prop({ required: true, enum: ['read', 'write', 'deny'] })
  permission!: 'read' | 'write' | 'deny';

  createdAt?: Date;
  updatedAt?: Date;
}

export const AclRuleSchema = SchemaFactory.createForClass(AclRule);
