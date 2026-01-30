import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, PipelineStage } from 'mongoose';
import { randomBytes } from 'crypto';
import { Note, NoteDocument } from './schemas/note.schema';
import { NoteFolder, NoteFolderDocument } from './schemas/note-folder.schema';
import { NoteShare, NoteShareDocument } from './schemas/note-share.schema';
import { NoteRevision, NoteRevisionDocument } from './schemas/note-revision.schema';
import {
  CreateNoteDto,
  NoteContentType,
  NotesQueryDto,
  NoteSort,
  NoteState,
  NoteTagsQueryDto,
  UpdateNoteDto
} from './dto/note.dto';
import { CreateNoteFolderDto, UpdateNoteFolderDto } from './dto/note-folder.dto';
import { CreateNoteShareDto } from './dto/note-share.dto';
import { CreateNoteRevisionDto } from './dto/note-revision.dto';
import { appConfig } from '../common/config';

type NoteSerializedInput = {
  _id: Types.ObjectId;
  title?: string;
  content?: string;
  contentType?: NoteContentType;
  tags?: string[];
  folderId?: Types.ObjectId | null;
  isPinned?: boolean;
  isFavorite?: boolean;
  isArchived?: boolean;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type FolderSerializedInput = {
  _id: Types.ObjectId;
  name: string;
  order?: number;
  createdAt?: Date;
  updatedAt?: Date;
};

type RevisionSerializedInput = {
  _id: Types.ObjectId;
  noteId: Types.ObjectId;
  title?: string;
  content?: string;
  createdAt?: Date;
};

type SortSpec = Record<string, 1 | -1 | { $meta: 'textScore' }>;

@Injectable()
export class NotesService {
  constructor(
    @InjectModel(Note.name)
    private readonly noteModel: Model<NoteDocument>,
    @InjectModel(NoteFolder.name)
    private readonly folderModel: Model<NoteFolderDocument>,
    @InjectModel(NoteShare.name)
    private readonly shareModel: Model<NoteShareDocument>,
    @InjectModel(NoteRevision.name)
    private readonly revisionModel: Model<NoteRevisionDocument>
  ) {}

  private toObjectId(id: string): Types.ObjectId {
    try {
      return new Types.ObjectId(id);
    } catch {
      throw new BadRequestException('Invalid id');
    }
  }

  private cleanTags(tags?: string[]): string[] {
    if (!tags) return [];
    const cleaned = tags
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0)
      .map((tag) => tag.slice(0, 32));
    return Array.from(new Set(cleaned)).slice(0, 20);
  }

  private async ensureFolder(userId: string, folderId?: string | null) {
    if (!folderId) return null;
    const folder = await this.folderModel.findOne({ _id: folderId, userId }).lean();
    if (!folder) throw new BadRequestException('Folder not found');
    return new Types.ObjectId(folderId);
  }

  private buildStateFilter(userId: string, state?: NoteState) {
    const filter: Record<string, unknown> = { userId: this.toObjectId(userId) };
    if (state === NoteState.Archived) {
      filter.isArchived = true;
      filter.deletedAt = null;
    } else if (state === NoteState.Trash) {
      filter.deletedAt = { $ne: null };
    } else {
      filter.isArchived = false;
      filter.deletedAt = null;
    }
    return filter;
  }

  private serializeNote(note: NoteSerializedInput) {
    return {
      id: String(note._id),
      title: note.title ?? '',
      content: note.content ?? '',
      contentType: note.contentType ?? 'markdown',
      tags: note.tags ?? [],
      folderId: note.folderId ? String(note.folderId) : null,
      isPinned: note.isPinned ?? false,
      isFavorite: note.isFavorite ?? false,
      isArchived: note.isArchived ?? false,
      deletedAt: note.deletedAt ? note.deletedAt.toISOString() : null,
      createdAt: note.createdAt ? note.createdAt.toISOString() : undefined,
      updatedAt: note.updatedAt ? note.updatedAt.toISOString() : undefined
    };
  }

  private serializeFolder(folder: FolderSerializedInput) {
    return {
      id: String(folder._id),
      name: folder.name,
      order: folder.order ?? 0,
      createdAt: folder.createdAt ? folder.createdAt.toISOString() : undefined,
      updatedAt: folder.updatedAt ? folder.updatedAt.toISOString() : undefined
    };
  }

  private serializeRevision(rev: RevisionSerializedInput) {
    return {
      id: String(rev._id),
      noteId: String(rev.noteId),
      title: rev.title ?? '',
      content: rev.content ?? '',
      createdAt: rev.createdAt ? rev.createdAt.toISOString() : undefined
    };
  }

  async listNotes(userId: string, query: NotesQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));
    const state = query.state ?? NoteState.Active;
    const filter: Record<string, unknown> = this.buildStateFilter(userId, state);

    if (query.folderId) {
      filter.folderId = this.toObjectId(query.folderId);
    }
    if (query.tag) {
      filter.tags = query.tag;
    }

    if (query.q) {
      filter.$text = { $search: query.q };
    }

    const sortKey = query.sort ?? NoteSort.UpdatedAt;
    let sort: SortSpec = { [sortKey]: -1 };
    if (state === NoteState.Active && !query.q) {
      sort = { isPinned: -1, [sortKey]: -1 };
    }
    if (query.q) {
      sort = { score: { $meta: 'textScore' }, updatedAt: -1 };
    }

    const [items, total] = await Promise.all([
      this.noteModel
        .find(filter, query.q ? { score: { $meta: 'textScore' } } : undefined)
        .sort(sort)
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      this.noteModel.countDocuments(filter)
    ]);

    return {
      items: items.map((note) => this.serializeNote(note)),
      page,
      pageSize,
      total
    };
  }

  async getNote(userId: string, id: string) {
    const note = await this.noteModel.findOne({ _id: id, userId: this.toObjectId(userId) }).lean();
    if (!note) throw new NotFoundException('Note not found');
    return this.serializeNote(note);
  }

  async createNote(userId: string, payload: CreateNoteDto) {
    const folderId = await this.ensureFolder(userId, payload.folderId);
    const created = await this.noteModel.create({
      userId: this.toObjectId(userId),
      title: payload.title ?? '',
      content: payload.content ?? '',
      contentType: payload.contentType ?? NoteContentType.Markdown,
      tags: this.cleanTags(payload.tags),
      folderId,
      isPinned: false,
      isFavorite: false,
      isArchived: false,
      deletedAt: null
    });
    return this.serializeNote(created.toObject());
  }

  async updateNote(userId: string, id: string, payload: UpdateNoteDto) {
    const note = await this.noteModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!note) throw new NotFoundException('Note not found');

    if (payload.title !== undefined) note.title = payload.title;
    if (payload.content !== undefined) note.content = payload.content;
    if (payload.contentType !== undefined) note.contentType = payload.contentType;
    if (payload.tags !== undefined) note.tags = this.cleanTags(payload.tags);
    if (payload.folderId !== undefined) {
      note.folderId = await this.ensureFolder(userId, payload.folderId);
    }
    if (payload.isPinned !== undefined) note.isPinned = payload.isPinned;
    if (payload.isFavorite !== undefined) note.isFavorite = payload.isFavorite;
    if (payload.isArchived !== undefined) note.isArchived = payload.isArchived;

    await note.save();
    return this.serializeNote(note.toObject());
  }

  async softDelete(userId: string, id: string) {
    const note = await this.noteModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!note) throw new NotFoundException('Note not found');
    note.deletedAt = new Date();
    await note.save();
  }

  async restore(userId: string, id: string) {
    const note = await this.noteModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!note) throw new NotFoundException('Note not found');
    note.deletedAt = null;
    await note.save();
    return this.serializeNote(note.toObject());
  }

  async hardDelete(userId: string, id: string) {
    const note = await this.noteModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!note) throw new NotFoundException('Note not found');
    if (!note.deletedAt) throw new BadRequestException('Note must be in trash');
    await this.noteModel.deleteOne({ _id: note._id });
  }

  async listFolders(userId: string) {
    const folders = await this.folderModel.find({ userId: this.toObjectId(userId) }).sort({ order: 1, name: 1 }).lean();
    return folders.map((folder) => this.serializeFolder(folder));
  }

  async createFolder(userId: string, payload: CreateNoteFolderDto) {
    const name = payload.name.trim();
    if (!name) throw new BadRequestException('Folder name required');
    const created = await this.folderModel.create({
      userId: this.toObjectId(userId),
      name,
      order: 0
    });
    return this.serializeFolder(created.toObject());
  }

  async updateFolder(userId: string, id: string, payload: UpdateNoteFolderDto) {
    const folder = await this.folderModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!folder) throw new NotFoundException('Folder not found');
    if (payload.name !== undefined) {
      const name = payload.name.trim();
      if (!name) throw new BadRequestException('Folder name required');
      folder.name = name;
    }
    if (payload.order !== undefined) folder.order = payload.order;
    await folder.save();
    return this.serializeFolder(folder.toObject());
  }

  async deleteFolder(userId: string, id: string) {
    const folder = await this.folderModel.findOne({ _id: id, userId: this.toObjectId(userId) });
    if (!folder) throw new NotFoundException('Folder not found');
    await this.noteModel.updateMany({ userId: this.toObjectId(userId), folderId: folder._id }, { $set: { folderId: null } });
    await this.folderModel.deleteOne({ _id: folder._id });
  }

  async listTags(userId: string, query: NoteTagsQueryDto) {
    const state = query.state ?? NoteState.Active;
    const match = this.buildStateFilter(userId, state);
    const pipeline: PipelineStage[] = [
      { $match: match },
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } }
    ];
    const results = await this.noteModel.aggregate(pipeline).exec();
    return results.map((row: { _id: string; count: number }) => ({ tag: row._id, count: row.count }));
  }

  async createRevision(userId: string, noteId: string, payload: CreateNoteRevisionDto) {
    const note = await this.noteModel.findOne({ _id: noteId, userId: this.toObjectId(userId) }).lean();
    if (!note) throw new NotFoundException('Note not found');
    const created = await this.revisionModel.create({
      userId: this.toObjectId(userId),
      noteId: note._id,
      title: payload.title ?? note.title ?? '',
      content: payload.content ?? note.content ?? ''
    });
    return this.serializeRevision(created.toObject());
  }

  async listRevisions(userId: string, noteId: string) {
    const revisions = await this.revisionModel
      .find({ userId: this.toObjectId(userId), noteId: this.toObjectId(noteId) })
      .sort({ createdAt: -1 })
      .lean();
    return revisions.map((rev) => this.serializeRevision(rev));
  }

  async restoreRevision(userId: string, noteId: string, revId: string) {
    const revision = await this.revisionModel.findOne({ _id: revId, userId: this.toObjectId(userId), noteId: this.toObjectId(noteId) });
    if (!revision) throw new NotFoundException('Revision not found');
    const note = await this.noteModel.findOne({ _id: noteId, userId: this.toObjectId(userId) });
    if (!note) throw new NotFoundException('Note not found');
    note.title = revision.title;
    note.content = revision.content;
    await note.save();
    return this.serializeNote(note.toObject());
  }

  async createShare(userId: string, noteId: string, payload: CreateNoteShareDto) {
    const note = await this.noteModel.findOne({ _id: noteId, userId: this.toObjectId(userId), deletedAt: null }).lean();
    if (!note) throw new NotFoundException('Note not found');
    const token = randomBytes(16).toString('hex');
    const created = await this.shareModel.create({
      ownerUserId: this.toObjectId(userId),
      noteId: this.toObjectId(noteId),
      token,
      visibility: payload.visibility ?? 'link',
      expiresAt: payload.expiresAt ? new Date(payload.expiresAt) : null
    });
    const url = `${appConfig.baseUrl}/public/notes/${token}`;
    return {
      id: String(created._id),
      noteId: String(created.noteId),
      token: created.token,
      visibility: created.visibility,
      expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
      url,
      createdAt: created.createdAt ? created.createdAt.toISOString() : undefined
    };
  }

  async deleteShare(userId: string, id: string) {
    const result = await this.shareModel.deleteOne({ _id: id, ownerUserId: this.toObjectId(userId) });
    if (!result.deletedCount) throw new NotFoundException('Share not found');
  }

  async getPublicNoteByToken(token: string) {
    const share = await this.shareModel.findOne({ token }).lean();
    if (!share) throw new NotFoundException('Share not found');
    if (share.visibility === 'private') throw new NotFoundException('Share not found');
    if (share.expiresAt && new Date(share.expiresAt).getTime() < Date.now()) {
      throw new NotFoundException('Share expired');
    }
    const note = await this.noteModel.findOne({ _id: share.noteId, deletedAt: null }).lean();
    if (!note) throw new NotFoundException('Note not found');
    return this.serializeNote(note);
  }
}
