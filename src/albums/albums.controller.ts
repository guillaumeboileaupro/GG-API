import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AddPhotosDto } from './dto/add-photos.dto';
import { CreateAlbumDto } from './dto/create-album.dto';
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
    const name = body.name || body.title || '';
    return this.albumsService.create(user.userId, name.trim());
  }

  @Post(':id/photos')
  async addPhotos(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: AddPhotosDto
  ) {
    return this.albumsService.addPhotos(user.userId, id, body.photoIds);
  }

  @Post(':id/items')
  async addItems(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: AddPhotosDto
  ) {
    return this.albumsService.addPhotos(user.userId, id, body.photoIds);
  }
}
