import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminOnlyGuard } from '../common/admin.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CvAgentService } from './cv-agent.service';
import { GenerateCvApplicationDto, UpdateCvApplicationDto } from './dto/cv-application.dto';

@ApiTags('cv-agent')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('cv-agent')
export class CvAgentController {
  constructor(private readonly cvAgentService: CvAgentService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }) {
    return this.cvAgentService.list(user.userId);
  }

  @Get(':id')
  get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.cvAgentService.get(user.userId, id);
  }

  @Post('generate')
  generate(
    @CurrentUser() user: { userId: string },
    @Body() body: GenerateCvApplicationDto
  ) {
    return this.cvAgentService.generate(user.userId, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateCvApplicationDto
  ) {
    return this.cvAgentService.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.cvAgentService.remove(user.userId, id);
  }
}
