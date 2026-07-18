import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CvModule } from '../cv/cv.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CvAgentClientService } from './cv-agent-client.service';
import { CvAgentController } from './cv-agent.controller';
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
  providers: [CvAgentService, CvAgentClientService, AdminOnlyGuard]
})
export class CvAgentModule {}
