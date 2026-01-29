import { Body, Controller, Delete, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UpdateMembershipDto } from './dto/update-membership.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { MembershipsService } from './memberships.service';

@ApiTags('memberships')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('memberships')
export class MembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  @Patch(':id')
  async updateRole(
    @CurrentUser() user: { userId: string; role: string },
    @Param('id') id: string,
    @Body() body: UpdateMembershipDto
  ) {
    return this.membershipsService.updateRole(user, id, body.role);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string; role: string }, @Param('id') id: string) {
    return this.membershipsService.remove(user, id);
  }
}
