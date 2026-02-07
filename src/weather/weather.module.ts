import { Module } from '@nestjs/common';
import { WeatherController } from './weather.controller';
import { WeatherService } from './weather.service';
import { WeatherProviderMeteoFrance } from './weather-provider-meteofrance';
import { WeatherProviderOpenMeteo } from './weather-provider-open-meteo';

@Module({
  controllers: [WeatherController],
  providers: [WeatherService, WeatherProviderMeteoFrance, WeatherProviderOpenMeteo]
})
export class WeatherModule {}
