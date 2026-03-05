import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { appConfig } from '../common/config';

export type WeatherHourDto = {
  time: string;
  hour: number;
  tempC: number;
  feelslikeC: number;
  condition: string;
  conditionCode: number;
  windKph: number;
  windDir: string;
  gustKph: number;
  humidity: number;
  precipMm: number;
  chanceOfRain: number;
  pressureMb: number;
  cloud: number;
  uv: number;
  visKm: number;
};

export type WeatherDaySummaryDto = {
  minC: number;
  maxC: number;
  avgC: number;
  condition: string;
  conditionCode: number;
  maxWindKph: number;
  totalPrecipMm: number;
  chanceOfRain: number;
  chanceOfSnow: number;
  avgHumidity: number;
  uv: number;
};

export type WeatherForecastDayDto = {
  date: string;
  day: WeatherDaySummaryDto;
  astro?: {
    sunrise: string;
    sunset: string;
  };
  hours: WeatherHourDto[];
};

export type WeatherPayloadDto = {
  provider: string;
  query: string;
  location: {
    name: string;
    region: string;
    country: string;
    tz: string;
    lat: number;
    lon: number;
    localTime: string;
  };
  current: {
    tempC: number;
    feelslikeC: number;
    humidity: number;
    windKph: number;
    windDir: string;
    gustKph: number;
    precipMm: number;
    pressureMb: number;
    uv: number;
    condition: string;
    conditionCode: number;
  };
  forecast: {
    days: WeatherForecastDayDto[];
  };
};

type MeteoFrancePlace = {
  name: string;
  region: string;
  country: string;
  insee: string;
  lat: number;
  lon: number;
};

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonRecord | JsonValue[];
interface JsonRecord {
  [key: string]: JsonValue;
}

@Injectable()
export class WeatherProviderMeteoFrance {
  private readonly baseUrl = (appConfig.meteoFranceBaseUrl || 'https://webservice.meteofrance.com').replace(/\/+$/, '');

  async fetchForecast(query: string): Promise<WeatherPayloadDto> {
    const token = (appConfig.meteoFranceApiKey || '').trim();
    if (!token) {
      throw new ServiceUnavailableException({
        error: 'weather_not_configured',
        message: 'METEOFRANCE_API_KEY is missing.'
      });
    }

    const place = await this.resolvePlace(query, token);
    const raw = await this.fetchJson(
      `${this.baseUrl}/v2/forecast?lat=${encodeURIComponent(String(place.lat))}&lon=${encodeURIComponent(
        String(place.lon)
      )}&token=${encodeURIComponent(token)}`
    );

    const days = this.normalizeDays(raw);
    const nowIso = this.nowIsoForTimezone(this.pickString(raw, ['position.timezone']) || place.country || 'UTC');

    const currentFromApi = this.pickRecord(raw, ['current_weather', 'current']);
    const closestHour = this.closestHour(days.flatMap((item) => item.hours));
    const current = currentFromApi ? this.mapCurrentFromRecord(currentFromApi, closestHour) : this.mapCurrentFromHour(closestHour);

    return {
      provider: 'meteofrance',
      query,
      location: {
        name: this.pickString(raw, ['position.name']) || place.name,
        region: place.region,
        country: place.country,
        tz: this.pickString(raw, ['position.timezone']) || 'UTC',
        lat: this.pickNumber(raw, ['position.lat']) ?? place.lat,
        lon: this.pickNumber(raw, ['position.lon']) ?? place.lon,
        localTime: nowIso
      },
      current,
      forecast: {
        days
      }
    };
  }

  private async resolvePlace(query: string, token: string): Promise<MeteoFrancePlace> {
    const coords = this.tryParseCoordinates(query);
    if (coords) {
      return {
        name: 'Current location',
        region: '',
        country: '',
        insee: '',
        lat: coords.lat,
        lon: coords.lon
      };
    }

    const candidates = [
      `${this.baseUrl}/v2/places?search=${encodeURIComponent(query)}&token=${encodeURIComponent(token)}`,
      `${this.baseUrl}/v2/place?search=${encodeURIComponent(query)}&token=${encodeURIComponent(token)}`
    ];

    let lastError: Error | null = null;
    for (const url of candidates) {
      try {
        const data = await this.fetchJson(url);
        const places = this.normalizePlaces(data);
        const selected = places[0];
        if (selected) {
          return selected;
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    if (lastError instanceof NotFoundException) {
      throw lastError;
    }

    throw new NotFoundException({
      error: 'weather_location_not_found',
      message: `City not found: ${query}`
    });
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

  private normalizePlaces(input: JsonValue | undefined): MeteoFrancePlace[] {
    const values = this.toArray(input);
    const direct = values.length ? values : this.toArray(this.pickUnknown(input, ['places', 'features', 'results', 'cities']));

    const places = direct
      .map((raw) => {
        const item = this.asRecord(raw);
        const properties = this.pickRecord(item, ['properties']) || item;
        const geometry = this.pickRecord(item, ['geometry']) || {};
        const coordinates = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];

        const lat =
          this.pickNumber(properties, ['lat', 'latitude']) ??
          this.pickNumber(item, ['lat', 'latitude']) ??
          (coordinates.length >= 2 ? Number(coordinates[1]) : undefined);
        const lon =
          this.pickNumber(properties, ['lon', 'lng', 'longitude']) ??
          this.pickNumber(item, ['lon', 'lng', 'longitude']) ??
          (coordinates.length >= 2 ? Number(coordinates[0]) : undefined);

        const latValue = Number(lat);
        const lonValue = Number(lon);
        if (!Number.isFinite(latValue) || !Number.isFinite(lonValue)) {
          return null;
        }

        const name =
          this.pickString(properties, ['name', 'label', 'city', 'nom']) ||
          this.pickString(item, ['name', 'label', 'city', 'nom']) ||
          'Unknown';
        const country =
          this.pickString(properties, ['country', 'country_code']) ||
          this.pickString(item, ['country', 'country_code']) ||
          'FR';

        return {
          name,
          region:
            this.pickString(properties, ['region', 'state', 'admin1', 'department']) ||
            this.pickString(item, ['region', 'state', 'admin1', 'department']) ||
            '',
          country,
          insee: this.pickString(properties, ['insee', 'insee_code']) || this.pickString(item, ['insee', 'insee_code']) || '',
          lat: latValue,
          lon: lonValue
        };
      })
      .filter(Boolean);
    return places as MeteoFrancePlace[];
  }

  private normalizeDays(raw: JsonValue | undefined): WeatherForecastDayDto[] {
    const dailyRaw = this.toArray(this.pickUnknown(raw, ['daily_forecast', 'forecast_daily', 'daily']));
    const hourlyRaw = this.toArray(this.pickUnknown(raw, ['hourly_forecast', 'forecast', 'hourly']));
    const hours = hourlyRaw.map((item) => this.mapHour(item)).filter((item) => item.time);

    const hoursByDay = new Map<string, WeatherHourDto[]>();
    for (const hour of hours) {
      const dateKey = hour.time.slice(0, 10);
      const bucket = hoursByDay.get(dateKey) || [];
      bucket.push(hour);
      hoursByDay.set(dateKey, bucket);
    }

    const fromDaily = dailyRaw
      .map((item) => {
        const record = this.asRecord(item);
        const date = this.pickDate(record, ['date', 'time', 'iso8601']) || this.fromTimestamp(this.pickNumber(record, ['dt', 'timestamp']));
        if (!date) return null;

        const dayHours = hoursByDay.get(date) || [];
        const minC = this.pickNumber(record, ['T.min', 'temperature.min', 'tmin']) ?? this.min(dayHours.map((h) => h.tempC));
        const maxC = this.pickNumber(record, ['T.max', 'temperature.max', 'tmax']) ?? this.max(dayHours.map((h) => h.tempC));
        const condition =
          this.pickString(record, ['weather12H.desc', 'weather.desc', 'condition.text']) ||
          dayHours[12]?.condition ||
          dayHours[0]?.condition ||
          'Unknown';
        const conditionCode =
          this.codeFromValue(this.pickUnknown(record, ['weather12H.icon', 'weather.icon', 'weather.code', 'condition.code']), condition) ||
          dayHours[12]?.conditionCode ||
          dayHours[0]?.conditionCode ||
          1006;

        const chanceOfRain =
          this.pickNumber(record, ['rain.probability', 'probarain', 'probability.rain', 'daily_chance_of_rain']) ??
          this.max(dayHours.map((h) => h.chanceOfRain));

        return {
          date,
          day: {
            minC,
            maxC,
            avgC: this.safeAvg([minC, maxC, this.pickNumber(record, ['T.value', 'temperature.value', 'temp']) ?? 0]),
            condition,
            conditionCode,
            maxWindKph:
              this.pickNumber(record, ['wind10m.speed', 'wind.speed']) ?? this.max(dayHours.map((h) => Math.max(h.windKph, h.gustKph))),
            totalPrecipMm:
              this.pickNumber(record, ['precipitation.24h', 'precipitation.total', 'rain.24h']) ??
              this.sum(dayHours.map((h) => h.precipMm)),
            chanceOfRain,
            chanceOfSnow:
              this.pickNumber(record, ['snow.probability', 'daily_chance_of_snow']) ??
              0,
            avgHumidity:
              this.pickNumber(record, ['humidity.value', 'humidity.avg']) ?? this.safeAvg(dayHours.map((h) => h.humidity)),
            uv: this.pickNumber(record, ['uv', 'uv.index']) ?? this.max(dayHours.map((h) => h.uv))
          },
          astro: {
            sunrise: this.pickString(record, ['sun.rise', 'astro.sunrise', 'sunrise']) || '',
            sunset: this.pickString(record, ['sun.set', 'astro.sunset', 'sunset']) || ''
          },
          hours: dayHours
        } satisfies WeatherForecastDayDto;
      })
      .filter(Boolean) as WeatherForecastDayDto[];

    if (fromDaily.length) {
      return fromDaily.slice(0, 7);
    }

    return Array.from(hoursByDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 7)
      .map(([date, dayHours]) => {
        const condition = dayHours[12]?.condition || dayHours[0]?.condition || 'Unknown';
        const conditionCode = dayHours[12]?.conditionCode || dayHours[0]?.conditionCode || 1006;
        return {
          date,
          day: {
            minC: this.min(dayHours.map((h) => h.tempC)),
            maxC: this.max(dayHours.map((h) => h.tempC)),
            avgC: this.safeAvg(dayHours.map((h) => h.tempC)),
            condition,
            conditionCode,
            maxWindKph: this.max(dayHours.map((h) => Math.max(h.windKph, h.gustKph))),
            totalPrecipMm: this.sum(dayHours.map((h) => h.precipMm)),
            chanceOfRain: this.max(dayHours.map((h) => h.chanceOfRain)),
            chanceOfSnow: 0,
            avgHumidity: this.safeAvg(dayHours.map((h) => h.humidity)),
            uv: this.max(dayHours.map((h) => h.uv))
          },
          astro: undefined,
          hours: dayHours
        };
      });
  }

  private mapCurrentFromRecord(record: JsonRecord, fallback?: WeatherHourDto): WeatherPayloadDto['current'] {
    const condition =
      this.pickString(record, ['condition.text', 'weather.desc', 'weatherDescription']) || fallback?.condition || 'Unknown';
    return {
      tempC: this.pickNumber(record, ['temp_c', 'temperature', 'T.value']) ?? fallback?.tempC ?? 0,
      feelslikeC: this.pickNumber(record, ['feelslike_c', 'feels_like', 'apparent_temperature']) ?? fallback?.feelslikeC ?? 0,
      humidity: this.pickNumber(record, ['humidity', 'humidity.value']) ?? fallback?.humidity ?? 0,
      windKph: this.pickNumber(record, ['wind_kph', 'wind.speed', 'windSpeed']) ?? fallback?.windKph ?? 0,
      windDir: this.pickString(record, ['wind_dir', 'wind.direction']) || fallback?.windDir || '',
      gustKph: this.pickNumber(record, ['gust_kph', 'wind.gust']) ?? fallback?.gustKph ?? 0,
      precipMm: this.pickNumber(record, ['precip_mm', 'rain.1h']) ?? fallback?.precipMm ?? 0,
      pressureMb: this.pickNumber(record, ['pressure_mb', 'sea_level', 'pressure']) ?? fallback?.pressureMb ?? 0,
      uv: this.pickNumber(record, ['uv']) ?? fallback?.uv ?? 0,
      condition,
      conditionCode: this.codeFromValue(this.pickUnknown(record, ['condition.code', 'weather.icon', 'weather.code']), condition) || fallback?.conditionCode || 1006
    };
  }

  private mapCurrentFromHour(hour?: WeatherHourDto): WeatherPayloadDto['current'] {
    if (!hour) {
      return {
        tempC: 0,
        feelslikeC: 0,
        humidity: 0,
        windKph: 0,
        windDir: '',
        gustKph: 0,
        precipMm: 0,
        pressureMb: 0,
        uv: 0,
        condition: 'Unknown',
        conditionCode: 1006
      };
    }
    return {
      tempC: hour.tempC,
      feelslikeC: hour.feelslikeC,
      humidity: hour.humidity,
      windKph: hour.windKph,
      windDir: hour.windDir,
      gustKph: hour.gustKph,
      precipMm: hour.precipMm,
      pressureMb: hour.pressureMb,
      uv: hour.uv,
      condition: hour.condition,
      conditionCode: hour.conditionCode
    };
  }

  private mapHour(item: JsonValue | undefined): WeatherHourDto {
    const record = this.asRecord(item);
    const time =
      this.pickString(record, ['time', 'iso8601', 'datetime']) ||
      this.fromTimestamp(this.pickNumber(record, ['dt', 'timestamp']), true) ||
      '';
    const condition =
      this.pickString(record, ['condition.text', 'weather.desc', 'weatherDescription']) || 'Unknown';

    const windDeg = this.pickNumber(record, ['wind.degree', 'wind_direction', 'wind.deg']) ?? NaN;

    return {
      time,
      hour: this.extractHour(time),
      tempC: this.pickNumber(record, ['temp_c', 'temperature', 'T.value', 'temp']) ?? 0,
      feelslikeC: this.pickNumber(record, ['feelslike_c', 'feels_like', 'apparent_temperature']) ?? this.pickNumber(record, ['temp_c', 'temperature', 'T.value', 'temp']) ?? 0,
      condition,
      conditionCode: this.codeFromValue(this.pickUnknown(record, ['condition.code', 'weather.icon', 'weather.code']), condition) || 1006,
      windKph: this.pickNumber(record, ['wind_kph', 'wind.speed', 'windSpeed']) ?? 0,
      windDir: this.pickString(record, ['wind_dir', 'wind.direction']) || (Number.isFinite(windDeg) ? this.directionFromDegrees(windDeg) : ''),
      gustKph: this.pickNumber(record, ['gust_kph', 'wind.gust']) ?? 0,
      humidity: this.pickNumber(record, ['humidity', 'humidity.value']) ?? 0,
      precipMm: this.pickNumber(record, ['precip_mm', 'rain.1h', 'precipitation.1h']) ?? 0,
      chanceOfRain: this.pickNumber(record, ['chance_of_rain', 'rain.probability', 'probarain', 'precipitation_probability']) ?? 0,
      pressureMb: this.pickNumber(record, ['pressure_mb', 'sea_level', 'pressure']) ?? 0,
      cloud: this.pickNumber(record, ['cloud', 'cloud_cover', 'clouds']) ?? 0,
      uv: this.pickNumber(record, ['uv']) ?? 0,
      visKm: this.pickNumber(record, ['vis_km', 'visibility']) ?? 0
    };
  }

  private closestHour(hours: WeatherHourDto[]): WeatherHourDto | undefined {
    if (!hours.length) return undefined;
    const now = Date.now();
    let best = hours[0];
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const item of hours) {
      const value = Date.parse(item.time.replace(' ', 'T'));
      if (!Number.isFinite(value)) continue;
      const diff = Math.abs(value - now);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item;
      }
    }
    return best;
  }

  private async fetchJson(url: string): Promise<JsonValue> {
    let response: Response;
    try {
      response = await fetch(url);
    } catch {
      throw new ServiceUnavailableException({
        error: 'weather_provider_error',
        message: 'Weather provider request failed.'
      });
    }

    let payload: JsonValue = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      if (response.status === 404 || response.status === 400) {
        throw new NotFoundException({
          error: 'weather_location_not_found',
          message: 'City not found.'
        });
      }
      throw new ServiceUnavailableException({
        error: 'weather_provider_error',
        message: this.extractProviderError(payload)
      });
    }

    return payload;
  }

  private extractProviderError(payload: JsonValue | undefined): string {
    const msg =
      this.pickString(payload, ['message', 'error', 'detail', 'description']) ||
      this.pickString(payload, ['errors.0.message']) ||
      'Weather provider error.';
    return msg;
  }

  private nowIsoForTimezone(tz: string): string {
    try {
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      })
        .formatToParts(now)
        .reduce<Record<string, string>>((acc, part) => {
          acc[part.type] = part.value;
          return acc;
        }, {});
      return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
    } catch {
      return new Date().toISOString().replace('T', ' ').slice(0, 19);
    }
  }

  private codeFromValue(value: JsonValue | undefined, conditionText: string): number {
    const raw = String(value || '').toLowerCase();
    const condition = (conditionText || '').toLowerCase();

    if (raw.includes('orage') || condition.includes('orage') || condition.includes('thunder')) return 1276;
    if (raw.includes('neige') || condition.includes('neige') || condition.includes('snow')) return 1210;
    if (
      raw.includes('pluie') ||
      condition.includes('pluie') ||
      condition.includes('rain') ||
      raw.includes('rain')
    ) {
      return 1183;
    }
    if (raw.includes('brouillard') || condition.includes('brouillard') || condition.includes('fog')) return 1135;
    if (raw.includes('clair') || condition.includes('ensoleille') || condition.includes('clear')) return 1000;
    if (raw.includes('nuage') || condition.includes('nuage') || condition.includes('cloud')) return 1006;

    const numeric = Number.parseInt(String(value || ''), 10);
    if (Number.isFinite(numeric)) {
      return numeric;
    }
    return 1006;
  }

  private directionFromDegrees(value: number): string {
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const index = Math.round((((value % 360) + 360) % 360) / 22.5) % 16;
    return directions[index];
  }

  private fromTimestamp(value?: number, withHour = false): string {
    if (!Number.isFinite(value || NaN)) return '';
    const dt = new Date((value as number) * 1000);
    if (Number.isNaN(dt.getTime())) return '';
    const iso = dt.toISOString();
    return withHour ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
  }

  private pickDate(record: JsonValue | undefined, paths: string[]): string {
    const raw = this.pickString(record, paths);
    if (!raw) return '';
    if (raw.length >= 10) return raw.slice(0, 10);
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) return '';
    return new Date(parsed).toISOString().slice(0, 10);
  }

  private extractHour(value?: string): number {
    if (!value) return 0;
    const timePart = value.includes(' ') ? value.split(' ')[1] : value;
    const hourRaw = timePart.split(':')[0] || '0';
    const parsed = Number.parseInt(hourRaw, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private safeAvg(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(1));
  }

  private max(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number(Math.max(...valid).toFixed(1));
  }

  private min(values: number[]): number {
    const valid = values.filter((value) => Number.isFinite(value));
    if (!valid.length) return 0;
    return Number(Math.min(...valid).toFixed(1));
  }

  private sum(values: number[]): number {
    return Number(values.filter((value) => Number.isFinite(value)).reduce((sum, value) => sum + value, 0).toFixed(1));
  }

  private pickUnknown(source: JsonValue | undefined, paths: string[]): JsonValue | undefined {
    for (const path of paths) {
      const value = this.readPath(source, path);
      if (value !== undefined && value !== null) {
        return value;
      }
    }
    return undefined;
  }

  private pickRecord(source: JsonValue | undefined, paths: string[]): JsonRecord | undefined {
    const found = this.pickUnknown(source, paths);
    if (!found || typeof found !== 'object' || Array.isArray(found)) return undefined;
    return found as JsonRecord;
  }

  private pickString(source: JsonValue | undefined, paths: string[]): string {
    const value = this.pickUnknown(source, paths);
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  }

  private pickNumber(source: JsonValue | undefined, paths: string[]): number | undefined {
    const value = this.pickUnknown(source, paths);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
  }

  private toArray(value: JsonValue | undefined): JsonValue[] {
    if (Array.isArray(value)) return value;
    return [];
  }

  private asRecord(value: JsonValue | undefined): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private readPath(source: JsonValue | undefined, path: string): JsonValue | undefined {
    if (!source || typeof source !== 'object') return undefined;
    const parts = path.split('.');
    let current: JsonValue | undefined = source;
    for (const part of parts) {
      if (!current || typeof current !== 'object') return undefined;
      const record = current as JsonRecord;
      current = record[part];
    }
    return current;
  }
}
