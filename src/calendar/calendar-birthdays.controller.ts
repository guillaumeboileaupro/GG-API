import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { CalendarService } from './calendar.service';
import { CreateBirthdayDto, UpdateBirthdayDto } from './dto/birthday.dto';

@ApiTags('calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('calendar/birthdays')
export class CalendarBirthdaysController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }) {
    return this.calendarService.listBirthdays(user.userId);
  }

  @Post()
  create(@CurrentUser() user: { userId: string }, @Body() body: CreateBirthdayDto) {
    return this.calendarService.createBirthday(user.userId, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateBirthdayDto
  ) {
    return this.calendarService.updateBirthday(user.userId, id, body);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    await this.calendarService.deleteBirthday(user.userId, id);
    return { success: true };
  }
}
