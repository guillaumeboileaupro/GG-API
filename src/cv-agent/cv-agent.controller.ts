import { BadRequestException, Body, Controller, Delete, Get, Optional, Param, Patch, Post, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CvAgentLegacyMemoryImportService } from './cv-agent-legacy-memory-import.service';
import { CvAgentArchiveImportService } from './cv-agent-archive-import.service';
import { CvAgentService } from './cv-agent.service';
import { AnalyzeCvApplicationDto, AnswerCvApplicationDto, ChatCvAgentDto, GenerateCvApplicationDto, ProposePublicCvProfileDto, ReviseCvApplicationDto, UpdateCvApplicationDto } from './dto/cv-application.dto';

@ApiTags('cv-agent')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('cv-agent')
export class CvAgentController {
  constructor(
    private readonly cvAgentService: CvAgentService,
    @Optional() private readonly legacyMemory?: CvAgentLegacyMemoryImportService,
    @Optional() private readonly archiveImport?: CvAgentArchiveImportService
  ) {}

  @Get('models') models() { return this.cvAgentService.models(); }
  @Get('sources/status') sourceStatus(@CurrentUser() user: { userId: string }) { return this.cvAgentService.sourceStatus(user.userId); }
  @Post('sources/sync') syncSources(@CurrentUser() user: { userId: string }) { return this.cvAgentService.syncSources(user.userId); }

  @Post('sources/import-zip')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 250 * 1024 * 1024, files: 1 } }))
  importSourcesZip(
    @CurrentUser() user: { userId: string },
    @UploadedFile() file?: Express.Multer.File,
    @Body('dryRun') dryRun?: string
  ) {
    if (!this.archiveImport) throw new BadRequestException('cv_agent_archive_import_unavailable');
    if (!file?.buffer?.length) throw new BadRequestException('cv_agent_archive_file_missing');
    return this.archiveImport.importZip(user.userId, file, dryRun === 'true');
  }

  @Post('memory/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024, files: 1 } }))
  importMemory(
    @CurrentUser() user: { userId: string },
    @UploadedFile() file?: Express.Multer.File
  ) {
    if (!this.legacyMemory) throw new BadRequestException('cv_agent_legacy_memory_import_unavailable');
    if (!file?.buffer?.length) throw new BadRequestException('cv_agent_legacy_memory_file_missing');
    let payload: unknown;
    try {
      payload = JSON.parse(file.buffer.toString('utf-8')) as unknown;
    } catch {
      throw new BadRequestException('cv_agent_legacy_memory_json_invalid');
    }
    return this.legacyMemory.import(user.userId, payload);
  }

  @Get('session') getSession(@CurrentUser() user: { userId: string }) { return this.cvAgentService.getSession(user.userId); }
  @Post('chat') chat(@CurrentUser() user: { userId: string }, @Body() body: ChatCvAgentDto) { return this.cvAgentService.chat(user.userId, body); }
  @Delete('session') clearSession(@CurrentUser() user: { userId: string }) { return this.cvAgentService.clearSession(user.userId); }
  @Post('public-profile/propose') proposePublicProfile(@CurrentUser() user: { userId: string }, @Body() body: ProposePublicCvProfileDto) { return this.cvAgentService.proposePublicProfile(user.userId, body); }
  @Post('public-profile/apply') applyPublicProfile(@CurrentUser() user: { userId: string }) { return this.cvAgentService.applyPublicProfile(user.userId); }
  @Get() list(@CurrentUser() user: { userId: string }) { return this.cvAgentService.list(user.userId); }
  @Post('analyze') analyze(@CurrentUser() user: { userId: string }, @Body() body: AnalyzeCvApplicationDto) { return this.cvAgentService.analyze(user.userId, body); }
  @Post(':id/answers') answer(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: AnswerCvApplicationDto) { return this.cvAgentService.answer(user.userId, id, body); }
  @Post(':id/generate') generate(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: GenerateCvApplicationDto) { return this.cvAgentService.generate(user.userId, id, body); }
  @Post(':id/revise') revise(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: ReviseCvApplicationDto) { return this.cvAgentService.revise(user.userId, id, body); }

  @Get(':id/download/cv')
  async downloadCv(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    const document = await this.cvAgentService.download(user.userId, id, 'cv');
    return new StreamableFile(document.buffer, { type: 'application/pdf', disposition: `attachment; filename="${document.filename}"` });
  }

  @Get(':id/download/letter')
  async downloadLetter(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    const document = await this.cvAgentService.download(user.userId, id, 'letter');
    return new StreamableFile(document.buffer, { type: 'application/pdf', disposition: `attachment; filename="${document.filename}"` });
  }

  @Get(':id/download/cv/tex')
  async downloadCvTex(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    const document = await this.cvAgentService.downloadTex(user.userId, id, 'cv');
    return new StreamableFile(document.buffer, { type: 'application/x-tex; charset=utf-8', disposition: `attachment; filename="${document.filename}"` });
  }

  @Get(':id/download/letter/tex')
  async downloadLetterTex(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    const document = await this.cvAgentService.downloadTex(user.userId, id, 'letter');
    return new StreamableFile(document.buffer, { type: 'application/x-tex; charset=utf-8', disposition: `attachment; filename="${document.filename}"` });
  }

  @Get(':id') get(@CurrentUser() user: { userId: string }, @Param('id') id: string) { return this.cvAgentService.get(user.userId, id); }
  @Patch(':id') update(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() body: UpdateCvApplicationDto) { return this.cvAgentService.update(user.userId, id, body); }
  @Delete(':id') remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) { return this.cvAgentService.remove(user.userId, id); }
}
