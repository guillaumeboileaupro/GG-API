import { Body, Controller, Delete, Get, Param, Patch, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CvAgentService } from './cv-agent.service';
import {
  ChatCvAgentDto,
  GenerateCvApplicationDto,
  ProposePublicCvProfileDto,
  UpdateCvApplicationDto
} from './dto/cv-application.dto';

@ApiTags('cv-agent')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('cv-agent')
export class CvAgentController {
  constructor(private readonly cvAgentService: CvAgentService) {}

  @Get('session')
  getSession(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.getSession(user.userId);
  }

  @Post('chat')
  chat(
    @CurrentUser() user: { userId: string },
    @Body() body: ChatCvAgentDto
  ) {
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

  @Post('generate')
  generate(
    @CurrentUser() user: { userId: string },
    @Body() body: GenerateCvApplicationDto
  ) {
    return this.cvAgentService.generate(user.userId, body);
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
