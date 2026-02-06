import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CreateAlbumDto } from './dto/create-album.dto';
import { AddAlbumImagesDto } from './dto/add-album-images.dto';
import { UpdateAlbumDto } from './dto/update-album.dto';
import { AlbumsService } from './albums.service';

@ApiTags('albums')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('albums')
export class AlbumsController {
  constructor(private readonly albumsService: AlbumsService) {}

  @Get()
  async list(@CurrentUser() user: { userId: string }) {
    return this.albumsService.list(user.userId);
  }

  @Post()
  async create(@CurrentUser() user: { userId: string }, @Body() body: CreateAlbumDto) {
    return this.albumsService.create(user.userId, body);
  }

  @Get(':id')
  async get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.albumsService.getAlbum(user.userId, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateAlbumDto
  ) {
    return this.albumsService.update(user.userId, id, body);
  }

  @Post(':id/images')
  async addImages(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: AddAlbumImagesDto
  ) {
    return this.albumsService.addImages(user.userId, id, body.imageIds);
  }

  @Delete(':id/images/:imageId')
  async removeImage(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Param('imageId') imageId: string
  ) {
    return this.albumsService.removeImage(user.userId, id, imageId);
  }
}
