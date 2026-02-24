import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminOnlyGuard } from '../common/admin.guard';
import { UsersModule } from '../users/users.module';
import { CvLinkedinController } from './cv-linkedin.controller';
import { CvController } from './cv.controller';
import { CvPublicController } from './cv-public.controller';
import { CvService } from './cv.service';
import { CvEducation, CvEducationSchema } from './schemas/cv-education.schema';
import { CvExperience, CvExperienceSchema } from './schemas/cv-experience.schema';
import { CvProfile, CvProfileSchema } from './schemas/cv-profile.schema';
import { CvPublication, CvPublicationSchema } from './schemas/cv-publication.schema';
import { CvSkill, CvSkillSchema } from './schemas/cv-skill.schema';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: CvProfile.name, schema: CvProfileSchema },
      { name: CvExperience.name, schema: CvExperienceSchema },
      { name: CvEducation.name, schema: CvEducationSchema },
      { name: CvPublication.name, schema: CvPublicationSchema },
      { name: CvSkill.name, schema: CvSkillSchema }
    ])
  ],
  controllers: [CvController, CvLinkedinController, CvPublicController],
  providers: [CvService, AdminOnlyGuard],
  exports: [CvService]
})
export class CvModule {}
