import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CvModule } from '../cv/cv.module';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CvAgentController } from './cv-agent.controller';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentService } from './cv-agent.service';
import { CvApplication, CvApplicationSchema } from './schemas/cv-application.schema';

@Module({
  imports: [
    CvModule,
    MongooseModule.forFeature([{ name: CvApplication.name, schema: CvApplicationSchema }])
  ],
  controllers: [CvAgentController],
  providers: [CvAgentService, CvAgentGeneratorService, AdminOnlyGuard]
})
export class CvAgentModule {}
