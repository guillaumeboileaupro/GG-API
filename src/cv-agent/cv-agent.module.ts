import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CvModule } from '../cv/cv.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentLatexService } from './cv-agent-latex.service';
import { CvAgentProviderService } from './cv-agent-provider.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplication, CvApplicationSchema } from './schemas/cv-application.schema';
import { CvAgentSession, CvAgentSessionSchema } from './schemas/cv-agent-session.schema';

@Module({
  imports: [
    CvModule,
    MongooseModule.forFeature([
      { name: CvApplication.name, schema: CvApplicationSchema },
      { name: CvAgentSession.name, schema: CvAgentSessionSchema }
    ])
  ],
  controllers: [CvAgentController],
  providers: [
    CvAgentService,
    CvAgentProviderService,
    CvAgentGeneratorService,
    CvAgentRendererService,
    CvAgentLatexService,
    AdminOnlyGuard
  ]
})
export class CvAgentModule {}
