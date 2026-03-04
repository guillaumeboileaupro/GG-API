import {
  BadRequestException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  CalendarEvent,
  CalendarEventDocument,
  CalendarRecurrence
} from './schemas/calendar-event.schema';
import { CalendarNote, CalendarNoteDocument } from './schemas/calendar-note.schema';
import { Birthday, BirthdayDocument } from './schemas/birthday.schema';
import {
  CalendarEventsQueryDto,
  CreateCalendarEventDto,
  UpdateCalendarEventDto,
  CalendarView
} from './dto/calendar-event.dto';
import {
  CalendarNotesQueryDto,
  CreateCalendarNoteDto,
  UpdateCalendarNoteDto
} from './dto/calendar-note.dto';
import { CreateBirthdayDto, UpdateBirthdayDto } from './dto/birthday.dto';

export type CalendarOccurrence = {
  id: string;
  occurrenceId: string;
  parentEventId: string;
  title: string;
  description?: string;
  location?: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  colorTag?: string;
  visibility: string;
  attendees?: { email?: string; name?: string }[];
  reminders: number[];
  recurrence: CalendarRecurrence;
  notes?: string;
};

@Injectable()
export class CalendarService {
  constructor(
    @InjectModel(CalendarEvent.name)
    private readonly eventModel: Model<CalendarEventDocument>,
    @InjectModel(CalendarNote.name)
    private readonly noteModel: Model<CalendarNoteDocument>,
    @InjectModel(Birthday.name)
    private readonly birthdayModel: Model<BirthdayDocument>
  ) {}

  private normalizeDate(input: string | Date): Date {
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private assertDateRange(startAt: Date, endAt: Date) {
    if (endAt <= startAt) {
      throw new BadRequestException('endAt must be after startAt');
    }
  }

  async listEvents(userId: string, query: CalendarEventsQueryDto) {
    const { from, to, view } = query;
    const now = new Date();
    const { rangeStart, rangeEnd } = this.resolveRange(from, to, view, now);

    const events = await this.eventModel.find({ userId: new Types.ObjectId(userId) }).lean();

    const occurrences = events.flatMap((event) =>
      this.expandOccurrences(event, rangeStart, rangeEnd)
    );

    occurrences.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    return occurrences;
  }

  async getEvent(userId: string, id: string) {
    const event = await this.eventModel.findOne({ _id: id, userId }).lean();
    if (!event) throw new NotFoundException('Event not found');
    return this.serializeEvent(event);
  }

  async createEvent(userId: string, payload: CreateCalendarEventDto) {
    const startAt = this.normalizeDate(payload.startAt);
    const endAt = this.normalizeDate(payload.endAt);
    this.assertDateRange(startAt, endAt);

    const created = await this.eventModel.create({
      userId,
      title: payload.title,
      description: payload.description,
      location: payload.location,
      startAt,
      endAt,
      allDay: payload.allDay ?? false,
      timezone: payload.timezone ?? 'local',
      colorTag: payload.colorTag,
      visibility: payload.visibility ?? 'private',
      attendees: payload.attendees ?? [],
      reminders: payload.reminders?.length ? payload.reminders : [30],
      recurrence: payload.recurrence ?? { freq: 'none', interval: 1 },
      notes: payload.notes
    });

    return this.serializeEvent(created.toObject());
  }

  async updateEvent(userId: string, id: string, payload: UpdateCalendarEventDto) {
    const event = await this.eventModel.findOne({ _id: id, userId });
    if (!event) throw new NotFoundException('Event not found');

    if (payload.startAt) {
      event.startAt = this.normalizeDate(payload.startAt);
    }
    if (payload.endAt) {
      event.endAt = this.normalizeDate(payload.endAt);
    }

    this.assertDateRange(event.startAt, event.endAt);

    if (payload.title !== undefined) event.title = payload.title;
    if (payload.description !== undefined) event.description = payload.description;
    if (payload.location !== undefined) event.location = payload.location;
    if (payload.allDay !== undefined) event.allDay = payload.allDay;
    if (payload.timezone !== undefined) event.timezone = payload.timezone;
    if (payload.colorTag !== undefined) event.colorTag = payload.colorTag;
    if (payload.visibility !== undefined) event.visibility = payload.visibility;
    if (payload.attendees !== undefined) event.attendees = payload.attendees;
    if (payload.reminders !== undefined) event.reminders = payload.reminders;
    if (payload.recurrence !== undefined) event.recurrence = payload.recurrence as CalendarRecurrence;
    if (payload.notes !== undefined) event.notes = payload.notes;

    await event.save();
    return this.serializeEvent(event.toObject());
  }

  async deleteEvent(userId: string, id: string) {
    const result = await this.eventModel.deleteOne({ _id: id, userId });
    if (!result.deletedCount) throw new NotFoundException('Event not found');
  }

  async listNotes(userId: string, query: CalendarNotesQueryDto) {
    const filter: Record<string, JsonValue> = { userId };

    if (query.relatedDate) {
      const dayStart = this.startOfDay(this.normalizeDate(query.relatedDate));
      const dayEnd = this.endOfDay(dayStart);
      filter.relatedDate = { $gte: dayStart, $lte: dayEnd };
    } else if (query.from && query.to) {
      filter.relatedDate = {
        $gte: this.startOfDay(this.normalizeDate(query.from)),
        $lte: this.endOfDay(this.normalizeDate(query.to))
      };
    }

    return this.noteModel.find(filter).sort({ pinned: -1, updatedAt: -1 }).lean();
  }

  async createNote(userId: string, payload: CreateCalendarNoteDto) {
    const created = await this.noteModel.create({
      userId,
      title: payload.title,
      content: payload.content,
      pinned: payload.pinned ?? false,
      relatedDate: payload.relatedDate ? this.normalizeDate(payload.relatedDate) : undefined
    });
    return created.toObject();
  }

  async updateNote(userId: string, id: string, payload: UpdateCalendarNoteDto) {
    const note = await this.noteModel.findOne({ _id: id, userId });
    if (!note) throw new NotFoundException('Note not found');
    if (payload.title !== undefined) note.title = payload.title;
    if (payload.content !== undefined) note.content = payload.content;
    if (payload.pinned !== undefined) note.pinned = payload.pinned;
    if (payload.relatedDate !== undefined) {
      note.relatedDate = payload.relatedDate ? this.normalizeDate(payload.relatedDate) : undefined;
    }
    await note.save();
    return note.toObject();
  }

  async deleteNote(userId: string, id: string) {
    const result = await this.noteModel.deleteOne({ _id: id, userId });
    if (!result.deletedCount) throw new NotFoundException('Note not found');
  }

  async listBirthdays(userId: string) {
    const birthdays = await this.birthdayModel.find({ userId }).lean();
    birthdays.sort((a, b) => a.date.localeCompare(b.date));
    return birthdays;
  }

  async createBirthday(userId: string, payload: CreateBirthdayDto) {
    const date = this.normalizeBirthdayDate(payload.date);
    const created = await this.birthdayModel.create({
      userId,
      name: payload.name,
      date,
      year: payload.year,
      relation: payload.relation,
      notes: payload.notes,
      reminderDaysBefore: payload.reminderDaysBefore ?? 7
    });
    return created.toObject();
  }

  async updateBirthday(userId: string, id: string, payload: UpdateBirthdayDto) {
    const birthday = await this.birthdayModel.findOne({ _id: id, userId });
    if (!birthday) throw new NotFoundException('Birthday not found');

    if (payload.name !== undefined) birthday.name = payload.name;
    if (payload.date !== undefined) birthday.date = this.normalizeBirthdayDate(payload.date);
    if (payload.year !== undefined) birthday.year = payload.year;
    if (payload.relation !== undefined) birthday.relation = payload.relation;
    if (payload.notes !== undefined) birthday.notes = payload.notes;
    if (payload.reminderDaysBefore !== undefined) birthday.reminderDaysBefore = payload.reminderDaysBefore;

    await birthday.save();
    return birthday.toObject();
  }

  async deleteBirthday(userId: string, id: string) {
    const result = await this.birthdayModel.deleteOne({ _id: id, userId });
    if (!result.deletedCount) throw new NotFoundException('Birthday not found');
  }

  async search(userId: string, q: string, from?: string, to?: string) {
    const regex = new RegExp(q, 'i');
    const eventFilter: Record<string, JsonValue> = {
      userId,
      $or: [{ title: regex }, { description: regex }, { location: regex }, { notes: regex }]
    };
    if (from && to) {
      eventFilter.startAt = { $lte: this.normalizeDate(to) };
      eventFilter.endAt = { $gte: this.normalizeDate(from) };
    }

    const noteFilter: Record<string, JsonValue> = {
      userId,
      $or: [{ title: regex }, { content: regex }]
    };
    if (from && to) {
      noteFilter.relatedDate = {
        $gte: this.startOfDay(this.normalizeDate(from)),
        $lte: this.endOfDay(this.normalizeDate(to))
      };
    }

    const [events, notes] = await Promise.all([
      this.eventModel.find(eventFilter).lean(),
      this.noteModel.find(noteFilter).lean()
    ]);

    return {
      events: events.map((event) => this.serializeEvent(event)),
      notes
    };
  }

  private resolveRange(from?: string, to?: string, view?: CalendarView, now = new Date()) {
    if (from && to) {
      return { rangeStart: this.normalizeDate(from), rangeEnd: this.normalizeDate(to) };
    }

    switch (view) {
      case CalendarView.Week:
        return { rangeStart: this.startOfWeek(now), rangeEnd: this.endOfWeek(now) };
      case CalendarView.Year:
        return { rangeStart: this.startOfYear(now), rangeEnd: this.endOfYear(now) };
      default:
        return { rangeStart: this.startOfMonth(now), rangeEnd: this.endOfMonth(now) };
    }
  }

  private serializeEvent(event: CalendarEvent & { _id: Types.ObjectId }) {
    return {
      id: event._id.toString(),
      title: event.title,
      description: event.description,
      location: event.location,
      startAt: event.startAt.toISOString(),
      endAt: event.endAt.toISOString(),
      allDay: event.allDay,
      timezone: event.timezone,
      colorTag: event.colorTag,
      visibility: event.visibility,
      attendees: event.attendees || [],
      reminders: event.reminders || [],
      recurrence: event.recurrence || { freq: 'none', interval: 1 },
      notes: event.notes
    };
  }

  private expandOccurrences(event: CalendarEvent & { _id: Types.ObjectId }, rangeStart: Date, rangeEnd: Date) {
    const occurrences: CalendarOccurrence[] = [];
    const startAt = new Date(event.startAt);
    const endAt = new Date(event.endAt);
    const duration = endAt.getTime() - startAt.getTime();
    const recurrence = event.recurrence || { freq: 'none', interval: 1 };

    const pushOccurrence = (occStart: Date) => {
      const occEnd = new Date(occStart.getTime() + duration);
      if (this.overlaps(occStart, occEnd, rangeStart, rangeEnd)) {
        occurrences.push({
          id: event._id.toString(),
          occurrenceId: `${event._id.toString()}:${occStart.toISOString()}`,
          parentEventId: event._id.toString(),
          title: event.title,
          description: event.description,
          location: event.location,
          startAt: occStart.toISOString(),
          endAt: occEnd.toISOString(),
          allDay: event.allDay,
          timezone: event.timezone,
          colorTag: event.colorTag,
          visibility: event.visibility,
          attendees: event.attendees || [],
          reminders: event.reminders || [],
          recurrence,
          notes: event.notes
        });
      }
    };

    if (!recurrence || recurrence.freq === 'none') {
      pushOccurrence(startAt);
      return occurrences;
    }

    const until = recurrence.until ? new Date(recurrence.until) : null;
    const maxCount = recurrence.count ?? null;
    let generated = 0;

    const stop = (current: Date) => {
      if (until && current > until) return true;
      if (maxCount && generated >= maxCount) return true;
      return false;
    };

    if (recurrence.freq === 'daily') {
      let current = new Date(startAt);
      const step = recurrence.interval || 1;
      while (current <= rangeEnd && !stop(current)) {
        if (current >= rangeStart) {
          pushOccurrence(new Date(current));
          generated += 1;
        } else {
          generated += 1;
        }
        current = this.addDays(current, step);
      }
      return occurrences;
    }

    if (recurrence.freq === 'weekly') {
      const step = recurrence.interval || 1;
      const weekdays = recurrence.byWeekday?.length ? recurrence.byWeekday : [startAt.getDay()];
      let current = new Date(rangeStart);
      while (current <= rangeEnd) {
        const weekDiff = this.weekIndex(startAt, current);
        if (weekDiff % step === 0 && weekdays.includes(current.getDay())) {
          if (!stop(current)) {
            pushOccurrence(new Date(current));
            generated += 1;
          }
        }
        current = this.addDays(current, 1);
        if (stop(current)) break;
      }
      return occurrences;
    }

    if (recurrence.freq === 'monthly') {
      let current = new Date(startAt);
      const step = recurrence.interval || 1;
      while (current <= rangeEnd && !stop(current)) {
        if (current >= rangeStart) {
          pushOccurrence(new Date(current));
          generated += 1;
        } else {
          generated += 1;
        }
        current = this.addMonths(current, step);
      }
      return occurrences;
    }

    if (recurrence.freq === 'yearly') {
      let current = new Date(startAt);
      const step = recurrence.interval || 1;
      while (current <= rangeEnd && !stop(current)) {
        if (current >= rangeStart) {
          pushOccurrence(new Date(current));
          generated += 1;
        } else {
          generated += 1;
        }
        current = this.addYears(current, step);
      }
      return occurrences;
    }

    return occurrences;
  }

  private overlaps(start: Date, end: Date, rangeStart: Date, rangeEnd: Date) {
    return start <= rangeEnd && end >= rangeStart;
  }

  private addDays(date: Date, days: number) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  }

  private addMonths(date: Date, months: number) {
    const next = new Date(date);
    const day = next.getDate();
    next.setDate(1);
    next.setMonth(next.getMonth() + months);
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    next.setDate(Math.min(day, lastDay));
    return next;
  }

  private addYears(date: Date, years: number) {
    const next = new Date(date);
    next.setFullYear(next.getFullYear() + years);
    return next;
  }

  private startOfDay(date: Date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  private endOfDay(date: Date) {
    const d = new Date(date);
    d.setHours(23, 59, 59, 999);
    return d;
  }

  private startOfWeek(date: Date) {
    const d = this.startOfDay(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day; // monday start
    return this.addDays(d, diff);
  }

  private endOfWeek(date: Date) {
    const start = this.startOfWeek(date);
    return this.endOfDay(this.addDays(start, 6));
  }

  private startOfMonth(date: Date) {
    return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
  }

  private endOfMonth(date: Date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
  }

  private startOfYear(date: Date) {
    return new Date(date.getFullYear(), 0, 1, 0, 0, 0, 0);
  }

  private endOfYear(date: Date) {
    return new Date(date.getFullYear(), 11, 31, 23, 59, 59, 999);
  }

  private weekIndex(start: Date, current: Date) {
    const startWeek = this.startOfWeek(start).getTime();
    const currentWeek = this.startOfWeek(current).getTime();
    const diff = currentWeek - startWeek;
    return Math.floor(diff / (7 * 24 * 60 * 60 * 1000));
  }

  private normalizeBirthdayDate(input: string) {
    const parts = input.split('-').map((value) => value.trim());
    if (parts.length === 2) {
      const [mm, dd] = parts;
      return `${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    }
    if (parts.length === 3) {
      const [, mm, dd] = parts;
      return `${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    }
    throw new BadRequestException('Invalid birthday date');
  }
}
