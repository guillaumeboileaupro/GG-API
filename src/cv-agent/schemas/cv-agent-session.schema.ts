import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CvAgentSessionDocument = CvAgentSession & Document;
export type CvAgentChatRole = 'user' | 'assistant';

export type CvAgentChatMessage = {
  role: CvAgentChatRole;
  content: string;
  createdAt: string;
};

@Schema({ timestamps: true, collection: 'cv_agent_sessions' })
export class CvAgentSession {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId!: Types.ObjectId;

  @Prop({
    type: [
      {
        role: { type: String, enum: ['user', 'assistant'], required: true },
        content: { type: String, required: true },
        createdAt: { type: String, required: true }
      }
    ],
    default: []
  })
  messages!: CvAgentChatMessage[];

  @Prop({ type: Object, default: null })
  pendingPublicProfile?: Record<string, unknown> | null;

  @Prop({ default: '' })
  pendingPublicProfileSummary?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CvAgentSessionSchema = SchemaFactory.createForClass(CvAgentSession);
