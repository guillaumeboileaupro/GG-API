import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { WeatherForecastDayDto, WeatherPayloadDto } from './weather-provider-meteofrance';

type OpenMeteoGeocodingResponse = {
  results?: Array<{
    name: string;
    admin1?: string;
    country?: string;
    latitude: number;
    longitude: number;
    timezone?: string;
  }>;
};

type OpenMeteoForecastResponse = {
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    precipitation?: number;
    pressure_msl?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
    weather_code?: number;
    is_day?: number;
    uv_index?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    weather_code?: number[];
    relative_humidity_2m?: number[];
    precipitation_probability?: number[];
    precipitation?: number[];
    pressure_msl?: number[];
    cloud_cover?: number[];
    uv_index?: number[];
    visibility?: number[];
    wind_speed_10m?: number[];
    wind_direction_10m?: number[];
    wind_gusts_10m?: number[];
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
    uv_index_max?: number[];
    sunrise?: string[];
    sunset?: string[];
  };
};

@Injectable()
export class WeatherProviderOpenMeteo {
  async fetchForecast(query: string): Promise<WeatherPayloadDto> {
    const location = await this.resolveLocation(query);
    const forecast = await this.fetchForecastRaw(location.lat, location.lon);
    const days = this.normalizeDays(forecast);
    const hoursFlat = days.flatMap((day) => day.hours);
    const closestHour = this.closestHour(hoursFlat);
    const current = forecast.current;

    return {
      provider: 'open-meteo',
      query,
      location: {
        name: location.name,
        region: location.region,
        country: location.country,
        tz: forecast.timezone || location.timezone || 'UTC',
        lat: location.lat,
        lon: location.lon,
        localTime: this.formatLocalTime(current?.time)
      },
      current: {
        tempC: this.toNumber(current?.temperature_2m),
        feelslikeC: this.toNumber(current?.apparent_temperature, closestHour?.feelslikeC ?? 0),
        humidity: this.toNumber(current?.relative_humidity_2m, closestHour?.humidity ?? 0),
        windKph: this.toNumber(current?.wind_speed_10m, closestHour?.windKph ?? 0),
        windDir: this.directionFromDegrees(this.toNumber(current?.wind_direction_10m, NaN)),
        gustKph: this.toNumber(current?.wind_gusts_10m, closestHour?.gustKph ?? 0),
        precipMm: this.toNumber(current?.precipitation, closestHour?.precipMm ?? 0),
        pressureMb: this.toNumber(current?.pressure_msl, closestHour?.pressureMb ?? 0),
        uv: this.toNumber(current?.uv_index, closestHour?.uv ?? 0),
        condition: this.weatherText(this.toNumber(current?.weather_code, closestHour?.conditionCode ?? 1006)),
        conditionCode: this.toNumber(current?.weather_code, closestHour?.conditionCode ?? 1006)
      },
      forecast: {
        days
      }
    };
  }

  private async resolveLocation(query: string): Promise<{
    name: string;
    region: string;
    country: string;
    lat: number;
    lon: number;
    timezone: string;
  }> {
    const coords = this.tryParseCoordinates(query);
    if (coords) {
      return {
        name: 'Current location',
        region: '',
        country: '',
        lat: coords.lat,
        lon: coords.lon,
        timezone: 'UTC'
      };
    }

    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      query
    )}&count=1&language=fr&format=json`;

    const response = await fetch(url);
    if (!response.ok) {
      throw new ServiceUnavailableException({
        error: 'weather_provider_error',
        message: 'Weather geocoding provider request failed.'
      });
    }

    const payload = (await response.json()) as OpenMeteoGeocodingResponse;
    const item = payload.results?.[0];
    if (!item) {
      throw new NotFoundException({
        error: 'weather_location_not_found',
        message: `City not found: ${query}`
      });
    }

    return {
      name: item.name || query,
      region: item.admin1 || '',
      country: item.country || '',
      lat: this.toNumber(item.latitude),
      lon: this.toNumber(item.longitude),
      timezone: item.timezone || 'UTC'
    };
  }

  private tryParseCoordinates(query: string): { lat: number; lon: number } | null {
    const match = query.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  private async fetchForecastRaw(lat: number, lon: number): Promise<OpenMeteoForecastResponse> {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(lat))}` +
      `&longitude=${encodeURIComponent(String(lon))}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,is_day,uv_index' +
      '&hourly=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,precipitation_probability,precipitation,pressure_msl,cloud_cover,uv_index,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset' +
      '&forecast_days=7&timezone=auto';

    const response = await fetch(url);
    if (!response.ok) {
      throw new ServiceUnavailableException({
        error: 'weather_provider_error',
        message: 'Weather forecast provider request failed.'
      });
    }

    return (await response.json()) as OpenMeteoForecastResponse;
  }

  private normalizeDays(raw: OpenMeteoForecastResponse): WeatherForecastDayDto[] {
    const hourly = raw.hourly || {};
    const time = hourly.time || [];
    const dayHours = new Map<string, WeatherForecastDayDto['hours']>();

    for (let index = 0; index < time.length; index += 1) {
      const iso = time[index];
      if (!iso) continue;
      const date = iso.slice(0, 10);
      const bucket = dayHours.get(date) || [];
      const code = this.toNumber(hourly.weather_code?.[index], 1006);
      const windDeg = this.toNumber(hourly.wind_direction_10m?.[index], NaN);
      bucket.push({
        time: iso.replace('T', ' '),
        hour: this.extractHour(iso),
        tempC: this.toNumber(hourly.temperature_2m?.[index]),
        feelslikeC: this.toNumber(hourly.apparent_temperature?.[index], this.toNumber(hourly.temperature_2m?.[index])),
        condition: this.weatherText(code),
        conditionCode: code,
        windKph: this.toNumber(hourly.wind_speed_10m?.[index]),
        windDir: this.directionFromDegrees(windDeg),
        gustKph: this.toNumber(hourly.wind_gusts_10m?.[index]),
        humidity: this.toNumber(hourly.relative_humidity_2m?.[index]),
        precipMm: this.toNumber(hourly.precipitation?.[index]),
        chanceOfRain: this.toNumber(hourly.precipitation_probability?.[index]),
        pressureMb: this.toNumber(hourly.pressure_msl?.[index]),
        cloud: this.toNumber(hourly.cloud_cover?.[index]),
        uv: this.toNumber(hourly.uv_index?.[index]),
        visKm: this.toNumber(hourly.visibility?.[index]) / 1000
      });
      dayHours.set(date, bucket);
    }

    const daily = raw.daily || {};
    const dates = daily.time || [];
    if (!dates.length) {
      return Array.from(dayHours.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, 7)
        .map(([date, hours]) => this.fallbackDay(date, hours));
    }

    return dates.slice(0, 7).map((date, index) => {
      const hours = dayHours.get(date) || [];
      const conditionCode = this.toNumber(daily.weather_code?.[index], hours[12]?.conditionCode ?? 1006);
      return {
        date,
        day: {
          minC: this.toNumber(daily.temperature_2m_min?.[index], this.min(hours.map((hour) => hour.tempC))),
          maxC: this.toNumber(daily.temperature_2m_max?.[index], this.max(hours.map((hour) => hour.tempC))),
          avgC: this.avg([
            this.toNumber(daily.temperature_2m_min?.[index], 0),
            this.toNumber(daily.temperature_2m_max?.[index], 0)
          ]),
          condition: this.weatherText(conditionCode),
          conditionCode,
          maxWindKph: this.toNumber(daily.wind_speed_10m_max?.[index], this.max(hours.map((hour) => hour.windKph))),
          totalPrecipMm: this.toNumber(daily.precipitation_sum?.[index], this.sum(hours.map((hour) => hour.precipMm))),
          chanceOfRain: this.toNumber(daily.precipitation_probability_max?.[index], this.max(hours.map((hour) => hour.chanceOfRain))),
          chanceOfSnow: 0,
          avgHumidity: this.avg(hours.map((hour) => hour.humidity)),
          uv: this.toNumber(daily.uv_index_max?.[index], this.max(hours.map((hour) => hour.uv)))
        },
        astro: {
          sunrise: this.formatTimeOnly(daily.sunrise?.[index]),
          sunset: this.formatTimeOnly(daily.sunset?.[index])
        },
        hours
      };
    });
  }

  private fallbackDay(date: string, hours: WeatherForecastDayDto['hours']): WeatherForecastDayDto {
    const pivot = hours[12] || hours[0];
    const conditionCode = pivot?.conditionCode ?? 1006;
    return {
      date,
      day: {
        minC: this.min(hours.map((item) => item.tempC)),
        maxC: this.max(hours.map((item) => item.tempC)),
        avgC: this.avg(hours.map((item) => item.tempC)),
        condition: this.weatherText(conditionCode),
        conditionCode,
        maxWindKph: this.max(hours.map((item) => item.windKph)),
        totalPrecipMm: this.sum(hours.map((item) => item.precipMm)),
        chanceOfRain: this.max(hours.map((item) => item.chanceOfRain)),
        chanceOfSnow: 0,
        avgHumidity: this.avg(hours.map((item) => item.humidity)),
        uv: this.max(hours.map((item) => item.uv))
      },
      astro: undefined,
      hours
    };
  }

  private closestHour(hours: WeatherForecastDayDto['hours']): WeatherForecastDayDto['hours'][number] | undefined {
    if (!hours.length) return undefined;
    const now = Date.now();
    let selected = hours[0];
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const hour of hours) {
      const timestamp = Date.parse(hour.time.replace(' ', 'T'));
      if (!Number.isFinite(timestamp)) continue;
      const diff = Math.abs(now - timestamp);
      if (diff < bestDiff) {
        bestDiff = diff;
        selected = hour;
      }
    }
    return selected;
  }

  private toNumber(value: JsonValue, fallback = 0): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Number(parsed.toFixed(1));
  }

  private min(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number(Math.min(...valid).toFixed(1));
  }

  private max(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number(Math.max(...valid).toFixed(1));
  }

  private avg(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(1));
  }

  private sum(values: number[]): number {
    return Number(
      values
        .filter((value) => Number.isFinite(value))
        .reduce((sum, value) => sum + value, 0)
        .toFixed(1)
    );
  }

  private extractHour(value: string): number {
    const hourPart = value.includes('T') ? value.split('T')[1] : value.includes(' ') ? value.split(' ')[1] : '00:00';
    const parsed = Number.parseInt((hourPart || '00').split(':')[0], 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private formatLocalTime(value?: string): string {
    if (!value) return new Date().toISOString().replace('T', ' ').slice(0, 19);
    if (value.includes('T')) return value.replace('T', ' ');
    return value;
  }

  private formatTimeOnly(value?: string): string {
    if (!value) return '';
    const raw = value.includes('T') ? value.split('T')[1] : value;
    return raw?.slice(0, 5) || '';
  }

  private weatherText(code: number): string {
    const mapping: Record<number, string> = {
      0: 'Clear sky',
      1: 'Mainly clear',
      2: 'Partly cloudy',
      3: 'Overcast',
      45: 'Fog',
      48: 'Depositing rime fog',
      51: 'Light drizzle',
      53: 'Moderate drizzle',
      55: 'Dense drizzle',
      56: 'Freezing drizzle',
      57: 'Freezing drizzle',
      61: 'Slight rain',
      63: 'Moderate rain',
      65: 'Heavy rain',
      66: 'Freezing rain',
      67: 'Freezing rain',
      71: 'Slight snow',
      73: 'Moderate snow',
      75: 'Heavy snow',
      77: 'Snow grains',
      80: 'Rain showers',
      81: 'Rain showers',
      82: 'Violent rain showers',
      85: 'Snow showers',
      86: 'Snow showers',
      95: 'Thunderstorm',
      96: 'Thunderstorm with hail',
      99: 'Thunderstorm with hail'
    };
    return mapping[code] || 'Unknown';
  }

  private directionFromDegrees(value: number): string {
    if (!Number.isFinite(value)) return '';
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const normalized = ((value % 360) + 360) % 360;
    const index = Math.round(normalized / 22.5) % directions.length;
    return directions[index];
  }
}
