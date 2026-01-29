import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('public/shares')
export class PublicSharesController {
  constructor(private readonly sharesService: SharesService) {}

  @Get(':token')
  async resolve(@Param('token') token: string) {
    return this.sharesService.resolvePublicShare(token);
  }
}
