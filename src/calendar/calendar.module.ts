import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CalendarEventsController } from './calendar-events.controller';
import { CalendarNotesController } from './calendar-notes.controller';
import { CalendarBirthdaysController } from './calendar-birthdays.controller';
import { CalendarSearchController } from './calendar-search.controller';
import { CalendarService } from './calendar.service';
import { CalendarEvent, CalendarEventSchema } from './schemas/calendar-event.schema';
import { CalendarNote, CalendarNoteSchema } from './schemas/calendar-note.schema';
import { Birthday, BirthdaySchema } from './schemas/birthday.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CalendarEvent.name, schema: CalendarEventSchema },
      { name: CalendarNote.name, schema: CalendarNoteSchema },
      { name: Birthday.name, schema: BirthdaySchema }
    ])
  ],
  controllers: [
    CalendarEventsController,
    CalendarNotesController,
    CalendarBirthdaysController,
    CalendarSearchController
  ],
  providers: [CalendarService]
})
export class CalendarModule {}
