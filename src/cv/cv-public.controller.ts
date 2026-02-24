import { Controller, Get, HttpException, HttpStatus, Param, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CvService } from './cv.service';

@ApiTags('cv')
@Controller()
export class CvPublicController {
  private readonly rateWindowMs = 60_000;
  private readonly rateMaxRequests = 30;
  private readonly requestHistory = new Map<string, number[]>();

  constructor(private readonly cvService: CvService) {}

  @Get('cv/github')
  @Get('public/cv/github')
  async getPublicGithub(@Req() request: Request): Promise<any> {
    this.assertRateLimit(request);
    return this.cvService.getPublicGithub();
  }

  @Get('cv/hal')
  @Get('public/cv/hal')
  async getPublicHal(@Req() request: Request): Promise<any> {
    this.assertRateLimit(request);
    return this.cvService.getPublicHal();
  }

  @Get('cv/thesis')
  @Get('public/cv/thesis')
  async getPublicThesis(@Req() request: Request): Promise<any> {
    this.assertRateLimit(request);
    return this.cvService.getPublicThesis();
  }

  @Get('cv/profile-json')
  @Get('public/cv/profile-json')
  async getPublicProfileJson(): Promise<any> {
    return this.cvService.getPublicHelperProfile();
  }

  @Get('cv/latest')
  @Get('public/cv/latest')
  async getLatestPublicCv(): Promise<any> {
    return this.cvService.getLatestPublic();
  }

  @Get('cv/:slug')
  @Get('public/cv/:slug')
  async getPublicBySlug(@Param('slug') slug: string): Promise<any> {
    return this.cvService.getPublicBySlug(slug);
  }

  @Get('public/orcid/works')
  async getPublicOrcidWorks(
    @Query('orcid') orcid: string | undefined,
    @Req() request: Request
  ): Promise<any> {
    this.assertRateLimit(request);
    return this.cvService.getPublicOrcidWorks(orcid);
  }

  @Get('public/orcid/profile')
  async getPublicOrcidProfile(
    @Query('orcid') orcid: string | undefined,
    @Req() request: Request
  ): Promise<any> {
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
