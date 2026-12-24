import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../common/public.decorator';
import { PublicContactSubmitDto } from './dto/public-contact-submit.dto';
import { PublicContactService } from './public-contact.service';

@ApiTags('public-contact')
@Controller('public/contact')
@Public()
export class PublicContactController {
  constructor(private readonly service: PublicContactService) {}

  @Get()
  @ApiOperation({ summary: 'Get public contact info', description: 'Returns the site owner’s publicly displayable contact details (email, phone, location, availability, social links) as configured via CONTACT_PUBLIC_* env vars.' })
  @ApiResponse({ status: 200, description: 'Public contact info.' })
  getInfo() {
    return this.service.getPublicInfo();
  }

  @Post()
  @ApiOperation({ summary: 'Submit a contact form message', description: 'Rate-limited per IP; forwards the message by email to the site owner.' })
  @ApiResponse({ status: 201, description: 'Message accepted and forwarded.' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this IP.' })
  async submit(@Body() body: PublicContactSubmitDto, @Req() req: Request) {
    const headerIp = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
    const ip = headerIp || req.ip || '';
    const ua = req.get('user-agent') || '';
    return this.service.submit(body, ip, ua);
  }
}
