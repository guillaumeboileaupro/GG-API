import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { WeatherQueryDto } from './dto/weather-query.dto';
import { WeatherService } from './weather.service';

@ApiTags('Weather')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller(['weather', 'api/weather'])
export class WeatherController {
  constructor(private readonly weather: WeatherService) {}

  @Get()
  async getWeather(@Query() query: WeatherQueryDto) {
    return this.weather.getWeather(query);
  }
}
