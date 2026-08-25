import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { Public } from '../common/public.decorator';
import { PublicContactSubmitDto } from './dto/public-contact-submit.dto';
import { PublicContactService } from './public-contact.service';

@Controller('public/contact')
@Public()
export class PublicContactController {
  constructor(private readonly service: PublicContactService) {}

  @Get()
  getInfo() {
    return this.service.getPublicInfo();
  }

  @Post()
  async submit(@Body() body: PublicContactSubmitDto, @Req() req: Request) {
    const headerIp = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
    const ip = headerIp || req.ip || '';
    const ua = req.get('user-agent') || '';
    return this.service.submit(body, ip, ua);
  }
}
