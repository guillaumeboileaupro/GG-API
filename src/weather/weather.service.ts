import { BadRequestException, Injectable } from '@nestjs/common';
import { appConfig } from '../common/config';
import { WeatherQueryDto } from './dto/weather-query.dto';
import { WeatherPayloadDto, WeatherProviderMeteoFrance } from './weather-provider-meteofrance';
import { WeatherProviderOpenMeteo } from './weather-provider-open-meteo';

type WeatherResponseDto = WeatherPayloadDto & {
  cache: {
    hit: boolean;
    expiresAt: string;
  };
};

type CacheEntry = {
  expiresAtMs: number;
  payload: WeatherPayloadDto;
};

@Injectable()
export class WeatherService {
  private readonly cacheTtlMs = 10 * 60 * 1000;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly meteoFrance: WeatherProviderMeteoFrance,
    private readonly openMeteo: WeatherProviderOpenMeteo
  ) {}

  async getWeather(query: WeatherQueryDto): Promise<WeatherResponseDto> {
    const locationQuery = this.resolveQuery(query);
    const cacheKey = locationQuery.toLowerCase();

    const cached = this.cache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAtMs > now) {
      return {
        ...cached.payload,
        cache: {
          hit: true,
          expiresAt: new Date(cached.expiresAtMs).toISOString()
        }
      };
    }

    const payload = await this.fetchFromConfiguredProvider(locationQuery);
    const expiresAtMs = now + this.cacheTtlMs;
    this.cache.set(cacheKey, { expiresAtMs, payload });

    return {
      ...payload,
      cache: {
        hit: false,
        expiresAt: new Date(expiresAtMs).toISOString()
      }
    };
  }

  private async fetchFromConfiguredProvider(locationQuery: string): Promise<WeatherPayloadDto> {
    const provider = (appConfig.weatherProvider || '').trim().toLowerCase();
    const hasMeteoFranceKey = Boolean((appConfig.meteoFranceApiKey || '').trim());

    // Local-safe behavior: if Meteo-France key is missing, fallback to Open-Meteo.
    if (provider === 'open-meteo' || provider === 'openmeteo') {
      return this.openMeteo.fetchForecast(locationQuery);
    }

    if (provider === 'meteofrance' || provider === 'meteo-france') {
      if (hasMeteoFranceKey) {
        return this.meteoFrance.fetchForecast(locationQuery);
      }
      return this.openMeteo.fetchForecast(locationQuery);
    }

    if (hasMeteoFranceKey) {
      return this.meteoFrance.fetchForecast(locationQuery);
    }
    return this.openMeteo.fetchForecast(locationQuery);
  }

  private resolveQuery(query: WeatherQueryDto): string {
    const direct = (query.q || '').trim();
    if (direct) return direct;

    const city = (query.city || '').trim();
    const country = (query.country || '').trim();
    if (city && country) return `${city},${country}`;
    if (city) return city;
    if (!city && country) {
      throw new BadRequestException('City is required when country is provided.');
    }

    const defaultCity = (appConfig.weatherDefaultCity || '').trim();
    const defaultCountry = (appConfig.weatherDefaultCountry || '').trim();
    if (defaultCity && defaultCountry) return `${defaultCity},${defaultCountry}`;
    if (defaultCity) return defaultCity;

    throw new BadRequestException('Missing location query. Provide city/country or q.');
  }
}
