import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ContactDto, PaginatedResponseDto, PaginationQueryDto } from 'gg-shared';
import { Contact, ContactDocument } from './schemas/contact.schema';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';

type ContactValueInput = { value: string; label?: string };

@Injectable()
export class ContactsService {
  constructor(@InjectModel(Contact.name) private readonly contactModel: Model<ContactDocument>) {}

  async list(ownerId: string, query: PaginationQueryDto = {}): Promise<PaginatedResponseDto<ContactDto>> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(500, Math.max(1, query.pageSize ?? 500));
    const filter = { ownerId: new Types.ObjectId(ownerId) };

    const [items, total] = await Promise.all([
      this.contactModel
        .find(filter)
        .sort({ displayName: 1, createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .exec(),
      this.contactModel.countDocuments(filter).exec()
    ]);

    return {
      items: items.map((item) => this.toDto(item)),
      page,
      pageSize,
      total
    };
  }

  async get(ownerId: string, id: string): Promise<ContactDto> {
    const item = await this.contactModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!item) {
      throw new NotFoundException('Contact not found');
    }
    return this.toDto(item);
  }

  async create(ownerId: string, payload: CreateContactDto): Promise<ContactDto> {
    if (!payload.lastName?.trim()) {
      throw new BadRequestException('Missing last name');
    }
    const emails = this.toContactValues(payload.email);
    const phones = this.toContactValues(payload.phone);
    const created = new this.contactModel({
      ownerId: new Types.ObjectId(ownerId),
      firstName: payload.firstName?.trim() || '',
      lastName: payload.lastName?.trim() || '',
      displayName: this.buildDisplayName(payload.firstName, payload.lastName, payload.email, payload.phone),
      emails,
      phones,
      company: payload.company?.trim() || '',
      address: payload.address?.trim() || '',
      notes: payload.notes?.trim() || '',
      tags: this.normalizeTags(payload.tags),
      source: 'local'
    });
    const saved = await created.save();
    return this.toDto(saved);
  }

  async update(ownerId: string, id: string, payload: UpdateContactDto): Promise<ContactDto> {
    const contact = await this.contactModel
      .findOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    if (!contact) {
      throw new NotFoundException('Contact not found');
    }
    if (payload.firstName !== undefined) {
      contact.firstName = payload.firstName?.trim() || '';
    }
    if (payload.lastName !== undefined) {
      contact.lastName = payload.lastName?.trim() || '';
    }
    if (payload.email !== undefined) {
      contact.emails = this.toContactValues(payload.email);
    }
    if (payload.phone !== undefined) {
      contact.phones = this.toContactValues(payload.phone);
    }
    if (payload.company !== undefined) {
      contact.company = payload.company?.trim() || '';
    }
    if (payload.address !== undefined) {
      contact.address = payload.address?.trim() || '';
    }
    if (payload.notes !== undefined) {
      contact.notes = payload.notes?.trim() || '';
    }
    if (payload.tags !== undefined) {
      contact.tags = this.normalizeTags(payload.tags);
    }
    contact.displayName = this.buildDisplayName(
      contact.firstName,
      contact.lastName,
      contact.emails?.[0]?.value,
      contact.phones?.[0]?.value
    );
    const saved = await contact.save();
    return this.toDto(saved);
  }

  async remove(ownerId: string, id: string): Promise<{ ok: true }> {
    await this.contactModel
      .deleteOne({ _id: new Types.ObjectId(id), ownerId: new Types.ObjectId(ownerId) })
      .exec();
    return { ok: true };
  }

  private toContactValues(value?: string): ContactValueInput[] {
    const trimmed = value?.trim();
    if (!trimmed) return [];
    return [{ value: trimmed }];
  }

  private normalizeTags(tags?: string[]): string[] {
    if (!tags?.length) return [];
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const tag of tags) {
      const normalized = tag.trim();
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(normalized);
    }
    return cleaned;
  }

  private buildDisplayName(firstName?: string, lastName?: string, email?: string, phone?: string) {
    const name = [firstName?.trim(), lastName?.trim()].filter(Boolean).join(' ').trim();
    if (name) return name;
    const fallback = email?.trim() || phone?.trim();
    return fallback || '';
  }

  private toDto(item: ContactDocument): ContactDto {
    return {
      id: item._id.toString(),
      firstName: item.firstName || undefined,
      lastName: item.lastName || undefined,
      displayName: item.displayName,
      emails: item.emails?.map((entry) => ({ value: entry.value, label: entry.label })) ?? [],
      phones: item.phones?.map((entry) => ({ value: entry.value, label: entry.label })) ?? [],
      company: item.company || undefined,
      address: item.address || undefined,
      notes: item.notes || undefined,
      tags: item.tags ?? [],
      source: item.source,
      googleResourceName: item.googleResourceName ?? undefined,
      createdAt: item.createdAt?.toISOString(),
      updatedAt: item.updatedAt?.toISOString()
    };
  }
}
