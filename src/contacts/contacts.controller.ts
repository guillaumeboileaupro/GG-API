import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ContactsService } from './contacts.service';
import { ContactsQueryDto } from './dto/contacts-query.dto';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';

@ApiTags('contacts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('contacts')
export class ContactsController {
  constructor(private readonly contactsService: ContactsService) {}

  @Get()
  async list(@CurrentUser() user: { userId: string }, @Query() query: ContactsQueryDto) {
    return this.contactsService.list(user.userId, query);
  }

  @Post()
  async create(@CurrentUser() user: { userId: string }, @Body() body: CreateContactDto) {
    return this.contactsService.create(user.userId, body);
  }

  @Get(':id')
  async get(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.contactsService.get(user.userId, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() body: UpdateContactDto
  ) {
    return this.contactsService.update(user.userId, id, body);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.contactsService.remove(user.userId, id);
  }
}
