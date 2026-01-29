import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { WelcomeService } from './welcome.service';
import { CreateWelcomeLocationDto } from './dto/welcome-location.dto';

@ApiTags('welcome')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('welcome')
export class WelcomeController {
  constructor(private readonly welcomeService: WelcomeService) {}

  @Get('summary')
  async summary(@CurrentUser() user: { userId: string }) {
    return this.welcomeService.summary(user.userId);
  }

  @Get('locations')
  async listLocations(@CurrentUser() user: { userId: string }) {
    return this.welcomeService.listLocations(user.userId);
  }

  @Post('locations')
  async addLocation(
    @CurrentUser() user: { userId: string },
    @Body() body: CreateWelcomeLocationDto
  ) {
    return this.welcomeService.addLocation(user.userId, body);
  }

  @Delete('locations/:id')
  async removeLocation(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.welcomeService.removeLocation(user.userId, id);
  }

  @Get('geocode')
  async geocode(@Query('query') query: string) {
    return this.welcomeService.geocode(query);
  }

  @Get('weather')
  async weather(@Query('lat') lat: string, @Query('lon') lon: string) {
    return this.welcomeService.weather(Number(lat), Number(lon));
  }
}
