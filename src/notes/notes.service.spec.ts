import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { NoteContentType, NoteSort, NoteState } from './dto/note.dto';
import { NotesService } from './notes.service';

type AnyObj = Record<string, any>;

const USER_ID = '507f1f77bcf86cd799439011';
const NOTE_ID = '507f1f77bcf86cd799439012';
const FOLDER_ID = '507f1f77bcf86cd799439013';
const REVISION_ID = '507f1f77bcf86cd799439014';

const makeNote = (overrides: AnyObj = {}) => {
  const note: AnyObj = {
    _id: overrides._id ?? new Types.ObjectId(NOTE_ID),
    userId: overrides.userId ?? new Types.ObjectId(USER_ID),
    title: overrides.title ?? 'Main note',
    content: overrides.content ?? 'Body',
    contentType: overrides.contentType ?? NoteContentType.Markdown,
    tags: overrides.tags ?? ['alpha'],
    folderId: overrides.folderId === undefined ? new Types.ObjectId(FOLDER_ID) : overrides.folderId,
    isPinned: overrides.isPinned ?? false,
    isFavorite: overrides.isFavorite ?? false,
    isArchived: overrides.isArchived ?? false,
    deletedAt: overrides.deletedAt ?? null,
    createdAt: overrides.createdAt ?? new Date('2026-07-09T12:00:00.000Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-07-09T12:30:00.000Z')
  };
  note.save = jest.fn().mockResolvedValue(note);
  note.toObject = jest.fn(() => ({ ...note }));
  return note;
};

const makeFolder = (overrides: AnyObj = {}) => {
  const folder: AnyObj = {
    _id: overrides._id ?? new Types.ObjectId(FOLDER_ID),
    userId: overrides.userId ?? new Types.ObjectId(USER_ID),
    name: overrides.name ?? 'Work',
    order: overrides.order ?? 0,
    createdAt: overrides.createdAt ?? new Date('2026-07-09T12:00:00.000Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-07-09T12:30:00.000Z')
  };
  folder.save = jest.fn().mockResolvedValue(folder);
  folder.toObject = jest.fn(() => ({ ...folder }));
  return folder;
};

const makeRevision = (overrides: AnyObj = {}) => {
  const revision: AnyObj = {
    _id: overrides._id ?? new Types.ObjectId(REVISION_ID),
    userId: overrides.userId ?? new Types.ObjectId(USER_ID),
    noteId: overrides.noteId ?? new Types.ObjectId(NOTE_ID),
    title: overrides.title ?? 'Older title',
    content: overrides.content ?? 'Older content',
    createdAt: overrides.createdAt ?? new Date('2026-07-08T12:00:00.000Z')
  };
  revision.toObject = jest.fn(() => ({ ...revision }));
  return revision;
};

describe('NotesService', () => {
  let service: NotesService;
  let noteModel: AnyObj;
  let folderModel: AnyObj;
  let revisionModel: AnyObj;

  beforeEach(() => {
    noteModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      countDocuments: jest.fn(),
      create: jest.fn(),
      deleteOne: jest.fn(),
      updateMany: jest.fn(),
      aggregate: jest.fn()
    };
    folderModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
      deleteOne: jest.fn()
    };
    revisionModel = {
      create: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn()
    };

    service = new NotesService(noteModel as any, folderModel as any, revisionModel as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('lists active notes with pinned-first ordering and rejects invalid folder ids', async () => {
    const note = makeNote({ tags: ['alpha', 'beta'] });
    const lean = jest.fn().mockResolvedValue([note]);
    const limit = jest.fn().mockReturnValue({ lean });
    const skip = jest.fn().mockReturnValue({ limit });
    const sort = jest.fn().mockReturnValue({ skip });
    noteModel.find.mockReturnValueOnce({ sort });
    noteModel.countDocuments.mockResolvedValueOnce(1);

    await expect(
      service.listNotes(USER_ID, { folderId: 'invalid-id' } as any)
    ).rejects.toThrow(new BadRequestException('Invalid id'));

    await expect(
      service.listNotes(USER_ID, {
        state: NoteState.Active,
        page: 1,
        pageSize: 20,
        sort: NoteSort.UpdatedAt
      })
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: NOTE_ID,
          tags: ['alpha', 'beta'],
          isPinned: false
        })
      ],
      page: 1,
      pageSize: 20,
      total: 1
    });

    expect(noteModel.find).toHaveBeenCalledWith(
      {
        userId: expect.any(Types.ObjectId),
        isArchived: false,
        deletedAt: null
      },
      undefined
    );
    expect(sort).toHaveBeenCalledWith({ isPinned: -1, updatedAt: -1 });
  });

  it('uses text search scoring and tag filters when querying notes', async () => {
    const note = makeNote({ title: 'Search hit' });
    const lean = jest.fn().mockResolvedValue([note]);
    const limit = jest.fn().mockReturnValue({ lean });
    const skip = jest.fn().mockReturnValue({ limit });
    const sort = jest.fn().mockReturnValue({ skip });
    noteModel.find.mockReturnValueOnce({ sort });
    noteModel.countDocuments.mockResolvedValueOnce(1);

    await expect(
      service.listNotes(USER_ID, {
        q: 'hit words',
        tag: 'project',
        state: NoteState.Archived,
        sort: NoteSort.CreatedAt
      })
    ).resolves.toEqual(
      expect.objectContaining({
        total: 1
      })
    );

    expect(noteModel.find).toHaveBeenCalledWith(
      {
        userId: expect.any(Types.ObjectId),
        isArchived: true,
        deletedAt: null,
        tags: 'project',
        $text: { $search: 'hit words' }
      },
      { score: { $meta: 'textScore' } }
    );
    expect(sort).toHaveBeenCalledWith({ score: { $meta: 'textScore' }, updatedAt: -1 });
  });

  it('creates a note with sanitized tags and an owned folder only', async () => {
    folderModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue(makeFolder())
    });
    noteModel.create.mockResolvedValueOnce(
      makeNote({
        title: 'Created',
        tags: ['alpha', 'beta', 'x'.repeat(32)]
      })
    );

    await expect(
      service.createNote(USER_ID, {
        title: 'Created',
        content: 'Text',
        tags: [' alpha ', 'beta', 'alpha', '', 'x'.repeat(40)],
        folderId: FOLDER_ID
      } as any)
    ).resolves.toEqual(
      expect.objectContaining({
        title: 'Created',
        tags: ['alpha', 'beta', 'x'.repeat(32)],
        folderId: FOLDER_ID
      })
    );

    expect(noteModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: expect.any(Types.ObjectId),
        folderId: expect.any(Types.ObjectId),
        tags: ['alpha', 'beta', 'x'.repeat(32)],
        isArchived: false,
        deletedAt: null
      })
    );
  });

  it('rejects create and update when the target folder is not owned by the caller', async () => {
    folderModel.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(null)
    });
    noteModel.findOne.mockResolvedValueOnce(makeNote());

    await expect(
      service.createNote(USER_ID, { folderId: FOLDER_ID } as any)
    ).rejects.toThrow(new BadRequestException('Folder not found'));

    await expect(
      service.updateNote(USER_ID, NOTE_ID, { folderId: FOLDER_ID } as any)
    ).rejects.toThrow(new BadRequestException('Folder not found'));
  });

  it('updates notes, clears folder links and rejects missing notes', async () => {
    const note = makeNote();
    noteModel.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(note);

    await expect(service.updateNote(USER_ID, NOTE_ID, { title: 'new' } as any)).rejects.toThrow(
      new NotFoundException('Note not found')
    );

    await expect(
      service.updateNote(USER_ID, NOTE_ID, {
        title: 'Updated',
        content: 'Rewritten',
        contentType: NoteContentType.Plain,
        tags: ['  keep ', 'keep', ''],
        folderId: null,
        isPinned: true,
        isFavorite: true,
        isArchived: true
      })
    ).resolves.toEqual(
      expect.objectContaining({
        title: 'Updated',
        content: 'Rewritten',
        contentType: NoteContentType.Plain,
        tags: ['keep'],
        folderId: null,
        isPinned: true,
        isFavorite: true,
        isArchived: true
      })
    );

    expect(note.save).toHaveBeenCalled();
    expect(note.folderId).toBeNull();
  });

  it('enforces trash before hard delete and preserves ownership checks on delete flows', async () => {
    const activeNote = makeNote({ deletedAt: null });
    const restorableNote = makeNote({ deletedAt: new Date('2026-07-09T12:45:00.000Z') });
    const trashedNote = makeNote({
      _id: new Types.ObjectId('507f1f77bcf86cd799439016'),
      deletedAt: new Date('2026-07-09T12:50:00.000Z')
    });
    noteModel.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(restorableNote)
      .mockResolvedValueOnce(activeNote)
      .mockResolvedValueOnce(trashedNote);
    noteModel.deleteOne.mockResolvedValueOnce({ deletedCount: 1 });

    await expect(service.softDelete(USER_ID, NOTE_ID)).rejects.toThrow(new NotFoundException('Note not found'));

    await expect(service.restore(USER_ID, NOTE_ID)).resolves.toEqual(
      expect.objectContaining({
        deletedAt: null
      })
    );
    expect(restorableNote.save).toHaveBeenCalled();

    await expect(service.hardDelete(USER_ID, NOTE_ID)).rejects.toThrow(
      new BadRequestException('Note must be in trash')
    );

    await expect(service.hardDelete(USER_ID, NOTE_ID)).resolves.toBeUndefined();
    expect(noteModel.deleteOne).toHaveBeenCalledWith({ _id: trashedNote._id });
  });

  it('manages folders with trimmed names and detaches notes before delete', async () => {
    folderModel.create.mockResolvedValueOnce(makeFolder({ name: 'Projects' }));
    folderModel.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeFolder({ name: ' Inbox ' }))
      .mockResolvedValueOnce(makeFolder({ name: 'Work' }));
    noteModel.updateMany.mockResolvedValueOnce({ modifiedCount: 2 });
    folderModel.deleteOne.mockResolvedValueOnce({ deletedCount: 1 });

    await expect(service.createFolder(USER_ID, { name: '   ' } as any)).rejects.toThrow(
      new BadRequestException('Folder name required')
    );

    await expect(service.createFolder(USER_ID, { name: ' Projects ' } as any)).resolves.toEqual(
      expect.objectContaining({ name: 'Projects' })
    );

    await expect(service.updateFolder(USER_ID, FOLDER_ID, { name: 'Renamed', order: 3 } as any)).rejects.toThrow(
      new NotFoundException('Folder not found')
    );

    await expect(service.updateFolder(USER_ID, FOLDER_ID, { name: '  Archive ', order: 4 } as any)).resolves.toEqual(
      expect.objectContaining({ name: 'Archive', order: 4 })
    );

    await expect(service.deleteFolder(USER_ID, FOLDER_ID)).resolves.toBeUndefined();
    expect(noteModel.updateMany).toHaveBeenCalledWith(
      { userId: expect.any(Types.ObjectId), folderId: expect.any(Types.ObjectId) },
      { $set: { folderId: null } }
    );
  });

  it('aggregates tags using the state filter', async () => {
    noteModel.aggregate.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue([
        { _id: 'project', count: 3 },
        { _id: 'urgent', count: 1 }
      ])
    });

    await expect(service.listTags(USER_ID, { state: NoteState.Trash } as any)).resolves.toEqual([
      { tag: 'project', count: 3 },
      { tag: 'urgent', count: 1 }
    ]);

    expect(noteModel.aggregate).toHaveBeenCalledWith([
      { $match: { userId: expect.any(Types.ObjectId), deletedAt: { $ne: null } } },
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } }
    ]);
  });

  it('creates revisions from owned notes and lists them newest-first', async () => {
    noteModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue(makeNote({ title: 'Current', content: 'Live body' }))
    });
    revisionModel.create.mockResolvedValueOnce(makeRevision({ title: 'Snapshot', content: 'Saved body' }));
    revisionModel.find.mockReturnValueOnce({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          makeRevision({ _id: new Types.ObjectId(REVISION_ID), title: 'Newest' }),
          makeRevision({ _id: new Types.ObjectId('507f1f77bcf86cd799439015'), title: 'Older' })
        ])
      })
    });

    await expect(
      service.createRevision(USER_ID, NOTE_ID, { title: 'Snapshot', content: 'Saved body' } as any)
    ).resolves.toEqual(
      expect.objectContaining({
        id: REVISION_ID,
        title: 'Snapshot',
        content: 'Saved body'
      })
    );

    await expect(service.listRevisions(USER_ID, NOTE_ID)).resolves.toEqual([
      expect.objectContaining({ title: 'Newest' }),
      expect.objectContaining({ title: 'Older' })
    ]);
  });

  it('restores a revision only when both the revision and note are owned', async () => {
    const note = makeNote({ title: 'Current', content: 'Current body' });
    const revision = makeRevision({ title: 'Old title', content: 'Old body' });
    revisionModel.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(revision)
      .mockResolvedValueOnce(revision);
    noteModel.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(note);

    await expect(service.restoreRevision(USER_ID, NOTE_ID, REVISION_ID)).rejects.toThrow(
      new NotFoundException('Revision not found')
    );

    await expect(service.restoreRevision(USER_ID, NOTE_ID, REVISION_ID)).rejects.toThrow(
      new NotFoundException('Note not found')
    );

    await expect(service.restoreRevision(USER_ID, NOTE_ID, REVISION_ID)).resolves.toEqual(
      expect.objectContaining({
        title: 'Old title',
        content: 'Old body'
      })
    );
    expect(note.save).toHaveBeenCalled();
  });
});
