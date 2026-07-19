import { Body, Controller, Delete, Get, Param, Patch, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CvAgentService } from './cv-agent.service';
import {
  AnalyzeCvApplicationDto,
  AnswerCvApplicationDto,
  ChatCvAgentDto,
  GenerateCvApplicationDto,
  ProposePublicCvProfileDto,
  ReviseCvApplicationDto,
  UpdateCvApplicationDto
} from './dto/cv-application.dto';

@ApiTags('cv-agent')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('cv-agent')
export class CvAgentController {
  constructor(private readonly cvAgentService: CvAgentService) {}

  @Get('models')
  models() {
    return this.cvAgentService.models();
  }

  @Get('knowledge')
  knowledge(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.knowledgeSummary(user.userId);
  }

  @Post('knowledge/reimport')
  reimportKnowledge(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.reimportKnowledge(user.userId);
  }

  @Get('session')
  getSession(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.getSession(user.userId);
  }

  @Post('chat')
  chat(@CurrentUser() user: { userId: string }, @Body() body: ChatCvAgentDto) {
    return this.cvAgentService.chat(user.userId, body);
  }

  @Delete('session')
  clearSession(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.clearSession(user.userId);
  }

  @Post('public-profile/propose')
  proposePublicProfile(
    @CurrentUser() user: { userId: string },
    @Body() body: ProposePublicCvProfileDto
  ) {
    return this.cvAgentService.proposePublicProfile(user.userId, body);
  }

  @Post('public-profile/apply')
  applyPublicProfile(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.applyPublicProfile(user.userId);
  }

  @Get()
  list(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.list(user.userId);
  }

  @Post('analyze')
  analyze(
    @CurrentUser() user: { userId: string },
    @Body() body: AnalyzeCvApplicationDto
  ) {
    return this.cvAgentService.analyze(user.userId, body);
  }

  @Post(':id/answers')
  answer(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: AnswerCvApplicationDto
  ) {
    return this.cvAgentService.answer(user.userId, id, body);
  }

  @Post(':id/generate')
  generate(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: GenerateCvApplicationDto
  ) {
    return this.cvAgentService.generate(user.userId, id, body);
  }

  @Post(':id/revise')
  revise(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: ReviseCvApplicationDto
  ) {
    return this.cvAgentService.revise(user.userId, id, body);
  }

  @Get(':id/download/cv')
  async downloadCv(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ) {
    const document = await this.cvAgentService.download(user.userId, id, 'cv');
    return new StreamableFile(document.buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${document.filename}"`
    });
  }

  @Get(':id/download/letter')
  async downloadLetter(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ) {
    const document = await this.cvAgentService.download(user.userId, id, 'letter');
    return new StreamableFile(document.buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${document.filename}"`
    });
  }

  @Get(':id/download/cv-source')
  async downloadCvSource(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ) {
    const document = await this.cvAgentService.downloadSource(user.userId, id, 'cv');
    return new StreamableFile(document.buffer, {
      type: 'application/x-tex',
      disposition: `attachment; filename="${document.filename}"`
    });
  }

  @Get(':id/download/letter-source')
  async downloadLetterSource(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string
  ) {
    const document = await this.cvAgentService.downloadSource(user.userId, id, 'letter');
    return new StreamableFile(document.buffer, {
      type: 'application/x-tex',
      disposition: `attachment; filename="${document.filename}"`
    });
  }

  @Get(':id')
  get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.cvAgentService.get(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateCvApplicationDto
  ) {
    return this.cvAgentService.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.cvAgentService.remove(user.userId, id);
  }
}
