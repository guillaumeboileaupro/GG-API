import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { Express } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ImportLinkedinDto, ImportOrcidDto, ImportResearchGateDto } from './dto/import-cv.dto';
import { UpdateCvProfileDto } from './dto/update-cv.dto';
import { CvService } from './cv.service';

@ApiTags('cv')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('cv')
export class CvController {
  constructor(private readonly cvService: CvService) {}

  // Legacy compatibility route
  @Get()
  async listLegacy(@CurrentUser() user: { userId: string }): Promise<any[]> {
    return this.cvService.listLegacy(user.userId);
  }

  // Legacy compatibility route
  @Post()
  async createLegacy(
    @CurrentUser() user: { userId: string },
    @Body() body: UpdateCvProfileDto
  ): Promise<any> {
    return this.cvService.patchMe(user.userId, body);
  }

  @Get('me')
  async getMe(@CurrentUser() user: { userId: string }): Promise<any> {
    return this.cvService.getMe(user.userId);
  }

  @Patch('me')
  async patchMe(
    @CurrentUser() user: { userId: string },
    @Body() body: UpdateCvProfileDto
  ): Promise<any> {
    return this.cvService.patchMe(user.userId, body);
  }

  // Legacy compatibility route
  @Patch(':id')
  async patchLegacy(
    @CurrentUser() user: { userId: string },
    @Body() body: UpdateCvProfileDto
  ): Promise<any> {
    return this.cvService.patchMe(user.userId, body);
  }

  @Post('import/orcid')
  async importOrcid(
    @CurrentUser() user: { userId: string },
    @Body() body: ImportOrcidDto
  ): Promise<any> {
    return this.cvService.importOrcid(user.userId, body);
  }

  @Post('import/linkedin')
  async importLinkedin(
    @CurrentUser() user: { userId: string },
    @Body() body: ImportLinkedinDto
  ): Promise<any> {
    return this.cvService.importLinkedin(user.userId, body);
  }

  @Post('import/researchgate')
  async importResearchGate(
    @CurrentUser() user: { userId: string },
    @Body() body: ImportResearchGateDto
  ): Promise<any> {
    return this.cvService.importResearchGate(user.userId, body);
  }

  @Post('refresh')
  async refresh(@CurrentUser() user: { userId: string }): Promise<any> {
    return this.cvService.refresh(user.userId);
  }

  @Get('helper/profile')
  @UseGuards(AdminOnlyGuard)
  async getHelperProfile(@CurrentUser() user: { userId: string }): Promise<any> {
    return this.cvService.getHelperProfile(user.userId);
  }

  @Post('helper/profile/validate')
  @UseGuards(AdminOnlyGuard)
  async validateHelperProfile(@Body() body: { profile?: unknown } | undefined): Promise<any> {
    return this.cvService.validateHelperProfile(body?.profile ?? body);
  }

  @Put('helper/profile')
  @UseGuards(AdminOnlyGuard)
  async saveHelperProfile(
    @CurrentUser() user: { userId: string },
    @Body() body: { profile?: unknown } | undefined
  ): Promise<any> {
    return this.cvService.saveHelperProfile(user.userId, body?.profile ?? body);
  }

  @Post('helper/parse-linkedin-zip')
  @UseGuards(AdminOnlyGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 }
    })
  )
  async parseLinkedinZip(@UploadedFile() file: Express.Multer.File): Promise<any> {
    return this.cvService.parseLinkedinZip(file);
  }
}
