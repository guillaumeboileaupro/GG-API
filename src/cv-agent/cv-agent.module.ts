import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CvModule } from '../cv/cv.module';
import { UsersModule } from '../users/users.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentArchiveImportService } from './cv-agent-archive-import.service';
import { CvAgentDeterministicMatchService } from './cv-agent-deterministic-match.service';
import { CvAgentEditorialGuardService } from './cv-agent-editorial-guard.service';
import { CvAgentEnhancedGeneratorService } from './cv-agent-enhanced-generator.service';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentKnowledgeService } from './cv-agent-knowledge.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentLegacyMemoryImportService } from './cv-agent-legacy-memory-import.service';
import { CvAgentMemoryLearningService } from './cv-agent-memory-learning.service';
import { CvAgentPrivateProfileBootstrap } from './cv-agent-private-profile.bootstrap';
import { CvAgentProviderService } from './cv-agent-provider.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentRepositoryImportService } from './cv-agent-repository-import.service';
import { CvAgentService } from './cv-agent.service';
import { CvAgentSourceService } from './cv-agent-source.service';
import { CvAgentKnowledge, CvAgentKnowledgeSchema } from './schemas/cv-agent-knowledge.schema';
import { CvAgentSource, CvAgentSourceSchema } from './schemas/cv-agent-source.schema';
import { CvApplication, CvApplicationSchema } from './schemas/cv-application.schema';
import { CvAgentSession, CvAgentSessionSchema } from './schemas/cv-agent-session.schema';

const mongoModels = MongooseModule.forFeature([
  { name: CvApplication.name, schema: CvApplicationSchema },
  { name: CvAgentSession.name, schema: CvAgentSessionSchema },
  { name: CvAgentKnowledge.name, schema: CvAgentKnowledgeSchema },
  { name: CvAgentSource.name, schema: CvAgentSourceSchema }
]);

@Module({
  imports: [CvModule, UsersModule, mongoModels],
  controllers: [CvAgentController],
  providers: [
    CvAgentService,
    CvAgentProviderService,
    CvAgentDeterministicMatchService,
    CvAgentMemoryLearningService,
    CvAgentLegacyMemoryImportService,
    CvAgentArchiveImportService,
    { provide: CvAgentGeneratorService, useClass: CvAgentEnhancedGeneratorService },
    CvAgentRendererService,
    CvAgentLatexService,
    CvAgentEditorialGuardService,
    CvAgentKnowledgeService,
    CvAgentSourceService,
    CvAgentRepositoryImportService,
    CvAgentPrivateProfileBootstrap,
    AdminOnlyGuard
  ]
})
export class CvAgentModule {}
