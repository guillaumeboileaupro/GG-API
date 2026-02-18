import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { appConfig } from '../common/config';
import { cleanupUploadedTempFile } from '../common/upload-temp';
import { CreateFolderDto } from './dto/create-folder.dto';
import { DeleteFileQueryDto, ListFilesQueryDto } from './dto/list-files.dto';
import { MoveFileDto } from './dto/move-file.dto';
import { UploadFileDto } from './dto/upload-file.dto';
import { ExtractZipDto, InspectZipQueryDto } from './dto/zip.dto';
import { FilesService } from './files.service';
import { MulterExceptionFilter } from './filters/multer-exception.filter';

@ApiTags('files')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('files/upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        path: { type: 'string', nullable: true },
        file: { type: 'string', format: 'binary' }
      },
      required: ['file']
    }
  })
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      dest: appConfig.uploadTmpDir,
      limits: {
        fileSize: appConfig.filesMaxUploadBytes
      }
    })
  )
  async upload(
    @CurrentUser() user: { userId: string },
    @UploadedFile() file: Express.Multer.File,
    @Body() body: UploadFileDto
  ): Promise<any> {
    try {
      return await this.filesService.upload(user.userId, file, body.path);
    } finally {
      await cleanupUploadedTempFile(file);
    }
  }

  @Get('files')
  async list(
    @CurrentUser() user: { userId: string },
    @Query() query: ListFilesQueryDto
  ): Promise<any> {
    return this.filesService.list(user.userId, query.path);
  }

  @Get('files/download')
  async download(
    @CurrentUser() user: { userId: string },
    @Query('path') path: string,
    @Res({ passthrough: true }) res: Response
  ) {
    if (!path) {
      throw new BadRequestException('path is required');
    }

    const file = await this.filesService.prepareDownload(user.userId, path);
    const safeName = sanitizeContentDispositionFilename(file.filename);
    const encoded = encodeURIComponent(file.filename);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encoded}`
    );
    return new StreamableFile(this.filesService.openReadStream(file.fullPath));
  }

  @Post('folders')
  async createFolder(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateFolderDto
  ): Promise<any> {
    return this.filesService.createFolder(user.userId, body.path);
  }

  @Delete('files')
  async remove(
    @CurrentUser() user: { userId: string },
    @Query() query: DeleteFileQueryDto
  ): Promise<any> {
    return this.filesService.deletePath(user.userId, query.path);
  }

  @Put('files/move')
  async move(
    @CurrentUser() user: { userId: string },
    @Body() body: MoveFileDto
  ): Promise<any> {
    const from = body.from ?? body.fromPath;
    const to = body.to ?? body.toPath;

    if (!from || !to) {
      throw new BadRequestException('from and to are required');
    }

    return this.filesService.move(user.userId, from, to);
  }

  @Get('files/zip/inspect')
  async inspectZip(
    @CurrentUser() user: { userId: string },
    @Query() query: InspectZipQueryDto
  ): Promise<any> {
    return this.filesService.inspectZip(user.userId, query.path);
  }

  @Post('files/zip/extract')
  async extractZip(
    @CurrentUser() user: { userId: string },
    @Body() body: ExtractZipDto
  ): Promise<any> {
    return this.filesService.extractZip(user.userId, body.zipPath, body.destinationPath, body.entries || []);
  }
}

const sanitizeContentDispositionFilename = (name: string): string =>
  (name || 'download')
    .replace(/[\r\n"]/g, '_')
    .replace(/[\u0000-\u001f]/g, '_')
    .trim() || 'download';
