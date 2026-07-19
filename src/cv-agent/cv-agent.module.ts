import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CvModule } from '../cv/cv.module';
import { UsersModule } from '../users/users.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentPrivateProfileBootstrap } from './cv-agent-private-profile.bootstrap';
import { CvAgentProviderService } from './cv-agent-provider.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvAgentKnowledge, CvAgentKnowledgeSchema } from './schemas/cv-agent-knowledge.schema';
import { CvApplication, CvApplicationSchema } from './schemas/cv-application.schema';
import { CvAgentSession, CvAgentSessionSchema } from './schemas/cv-agent-session.schema';

@Module({
  imports: [
    CvModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: CvApplication.name, schema: CvApplicationSchema },
      { name: CvAgentSession.name, schema: CvAgentSessionSchema },
      { name: CvAgentKnowledge.name, schema: CvAgentKnowledgeSchema }
    ])
  ],
  controllers: [CvAgentController],
  providers: [
    CvAgentService,
    CvAgentProviderService,
    CvAgentGeneratorService,
    CvAgentRendererService,
    CvAgentLatexService,
    CvAgentKnowledgeService,
    CvAgentPrivateProfileBootstrap,
    AdminOnlyGuard
  ]
})
export class CvAgentModule {}
