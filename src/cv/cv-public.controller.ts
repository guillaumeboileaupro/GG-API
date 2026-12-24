import { Controller, Get, HttpException, HttpStatus, Param, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../common/public.decorator';
import { CvService } from './cv.service';

@ApiTags('cv')
@Controller()
@Public()
export class CvPublicController {
  private readonly rateWindowMs = 60_000;
  private readonly rateMaxRequests = 30;
  private readonly requestHistory = new Map<string, number[]>();

  constructor(private readonly cvService: CvService) {}

  @Get('cv/github')
  @Get('public/cv/github')
  @ApiOperation({ summary: 'Public GitHub activity for the CV', description: 'IP-rate-limited (30 req/min).' })
  @ApiResponse({ status: 200, description: 'GitHub activity summary.' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async getPublicGithub(@Req() request: Request) {
    this.assertRateLimit(request);
    return this.cvService.getPublicGithub();
  }

  @Get('cv/hal')
  @Get('public/cv/hal')
  @ApiOperation({ summary: 'Public HAL publications for the CV', description: 'IP-rate-limited (30 req/min).' })
  @ApiResponse({ status: 200, description: 'HAL publication list.' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async getPublicHal(@Req() request: Request) {
    this.assertRateLimit(request);
    return this.cvService.getPublicHal();
  }

  @Get('cv/thesis')
  @Get('public/cv/thesis')
  @ApiOperation({ summary: 'Public thesis info for the CV', description: 'IP-rate-limited (30 req/min).' })
  @ApiResponse({ status: 200, description: 'Thesis metadata (theses.fr).' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async getPublicThesis(@Req() request: Request) {
    this.assertRateLimit(request);
    return this.cvService.getPublicThesis();
  }

  @Get('cv/profile-json')
  @Get('public/cv/profile-json')
  @ApiOperation({ summary: 'Public CV profile as JSON', description: 'Structured profile data used to render the public CV page.' })
  @ApiResponse({ status: 200, description: 'Profile JSON.' })
  async getPublicProfileJson() {
    return this.cvService.getPublicHelperProfile();
  }

  @Get('cv/latest')
  @Get('public/cv/latest')
  @ApiOperation({ summary: 'Latest published CV', description: 'Returns the most recently published public CV.' })
  @ApiResponse({ status: 200, description: 'Latest public CV.' })
  @ApiResponse({ status: 404, description: 'No public CV has been published yet.' })
  async getLatestPublicCv() {
    return this.cvService.getLatestPublic();
  }

  @Get('cv/:slug')
  @Get('public/cv/:slug')
  @ApiParam({ name: 'slug', description: 'Public slug identifying the published CV.' })
  @ApiOperation({ summary: 'Published CV by slug' })
  @ApiResponse({ status: 200, description: 'Public CV matching the slug.' })
  @ApiResponse({ status: 404, description: 'No public CV found for this slug.' })
  async getPublicBySlug(@Param('slug') slug: string) {
    return this.cvService.getPublicBySlug(slug);
  }

  @Get('public/orcid/works')
  @ApiOperation({ summary: 'Public ORCID works', description: 'Proxies ORCID’s public works API. IP-rate-limited (30 req/min).' })
  @ApiQuery({ name: 'orcid', required: false, description: 'ORCID id to look up; defaults to the configured CV_ORCID_ID.' })
  @ApiResponse({ status: 200, description: 'ORCID works list.' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async getPublicOrcidWorks(
    @Query('orcid') orcid: string | undefined,
    @Req() request: Request
  ) {
    this.assertRateLimit(request);
    return this.cvService.getPublicOrcidWorks(orcid);
  }

  @Get('public/orcid/profile')
  @ApiOperation({ summary: 'Public ORCID profile', description: 'Proxies ORCID’s public profile API. IP-rate-limited (30 req/min).' })
  @ApiQuery({ name: 'orcid', required: false, description: 'ORCID id to look up; defaults to the configured CV_ORCID_ID.' })
  @ApiResponse({ status: 200, description: 'ORCID profile summary.' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async getPublicOrcidProfile(
    @Query('orcid') orcid: string | undefined,
    @Req() request: Request
  ) {
    this.assertRateLimit(request);
    return this.cvService.getPublicOrcidProfile(orcid);
  }

  private assertRateLimit(request: Request): void {
    const ip = this.extractClientIp(request);
    const now = Date.now();
    const threshold = now - this.rateWindowMs;
    const current = this.requestHistory.get(ip) || [];
    const pruned = current.filter((timestamp) => timestamp >= threshold);

    if (pruned.length >= this.rateMaxRequests) {
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }

    pruned.push(now);
    this.requestHistory.set(ip, pruned);
  }

  private extractClientIp(request: Request): string {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    if (Array.isArray(forwarded) && forwarded.length > 0) {
      return forwarded[0].trim();
    }
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}
