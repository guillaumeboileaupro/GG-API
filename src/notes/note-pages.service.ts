import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { NotePage, NotePageDocument } from './schemas/note-page.schema';
import { NoteBlock, NoteBlockDocument } from './schemas/note-block.schema';
import { NoteLink, NoteLinkDocument } from './schemas/note-link.schema';
import { NoteTemplate, NoteTemplateDocument } from './schemas/note-template.schema';
import { NotePageRevision, NotePageRevisionDocument } from './schemas/note-page-revision.schema';
import { CreateNotePageDto, ListNotePagesDto, NotePageSort, NotePageState, UpdateNotePageDto } from './dto/note-page.dto';
import { CreateNoteBlockDto, ReorderBlocksDto, UpdateNoteBlockDto } from './dto/note-block.dto';
import { CreateNoteLinkDto } from './dto/note-link.dto';
import { CreateNoteTemplateDto, CreatePageFromTemplateDto } from './dto/note-template.dto';
import { CreateNotePageRevisionDto } from './dto/note-page-revision.dto';
import { CreateShareDto } from '../shares/dto/create-share.dto';
import { SharesService } from '../shares/shares.service';

type RichText = { text: string; bold?: boolean; italic?: boolean; underline?: boolean; code?: boolean; link?: string };

@Injectable()
export class NotePagesService {
  constructor(
    @InjectModel(NotePage.name) private readonly pageModel: Model<NotePageDocument>,
    @InjectModel(NoteBlock.name) private readonly blockModel: Model<NoteBlockDocument>,
    @InjectModel(NoteLink.name) private readonly linkModel: Model<NoteLinkDocument>,
    @InjectModel(NoteTemplate.name) private readonly templateModel: Model<NoteTemplateDocument>,
    @InjectModel(NotePageRevision.name) private readonly revisionModel: Model<NotePageRevisionDocument>,
    private readonly sharesService: SharesService
  ) {}

  private toObjectId(id?: string | null, label = 'id') {
    if (!id) return null;
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException(`Invalid ${label}`);
    return new Types.ObjectId(id);
  }

  private serializePage(page: NotePageDocument) {
    return {
      id: page._id.toString(),
      parentId: page.parentId ? page.parentId.toString() : null,
      title: page.title ?? 'Sans titre',
      icon: page.icon ?? null,
      coverUrl: page.coverUrl ?? null,
      isFavorite: page.isFavorite ?? false,
      isArchived: page.isArchived ?? false,
      deletedAt: page.deletedAt ? page.deletedAt.toISOString() : null,
      lastOpenedAt: page.lastOpenedAt ? page.lastOpenedAt.toISOString() : null,
      createdAt: page.createdAt ? page.createdAt.toISOString() : undefined,
      updatedAt: page.updatedAt ? page.updatedAt.toISOString() : undefined
    };
  }

  private serializeBlock(block: NoteBlockDocument) {
    return {
      id: block._id.toString(),
      pageId: block.pageId.toString(),
      type: block.type,
      order: block.order,
      parentBlockId: block.parentBlockId ? block.parentBlockId.toString() : null,
      props: block.props ?? {}
    };
  }

  private buildStateFilter(userId: string, state?: NotePageState) {
    const filter: Record<string, unknown> = { userId: this.toObjectId(userId) };
    if (state === NotePageState.Archived) {
      filter.isArchived = true;
      filter.deletedAt = null;
    } else if (state === NotePageState.Trash) {
      filter.deletedAt = { $ne: null };
    } else {
      filter.isArchived = false;
      filter.deletedAt = null;
    }
    return filter;
  }

  private flattenText(props: Record<string, unknown> | undefined): string {
    if (!props) return '';
    const readRich = (rt?: RichText[]) => (rt || []).map((r) => r.text).join(' ');
    if (Array.isArray(props['richText'])) return readRich(props['richText'] as RichText[]);
    if (Array.isArray(props['title'])) return readRich(props['title'] as RichText[]);
    if (typeof props['text'] === 'string') return props['text'] as string;
    if (typeof props['url'] === 'string') return props['url'] as string;
    if (typeof props['name'] === 'string') return props['name'] as string;
    return '';
  }

  async listPages(userId: string, query: ListNotePagesDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));
    const filter: Record<string, unknown> = this.buildStateFilter(userId, query.state ?? NotePageState.Active);
    if (query.parentId) filter.parentId = this.toObjectId(query.parentId, 'parentId');
    if (query.q) filter.$text = { $search: query.q };

    const sortKey = query.sort ?? NotePageSort.UpdatedAt;
    const sort: Record<string, 1 | -1> = { [sortKey]: -1 };

    const [items, total] = await Promise.all([
      this.pageModel.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).exec(),
      this.pageModel.countDocuments(filter).exec()
    ]);

    return { items: items.map((p) => this.serializePage(p)), page, pageSize, total };
  }

  async createPage(userId: string, payload: CreateNotePageDto) {
    if (payload.templateId) {
      return this.createFromTemplate(userId, payload.templateId, { parentId: payload.parentId });
    }
    const created = await this.pageModel.create({
      userId: this.toObjectId(userId),
      parentId: this.toObjectId(payload.parentId, 'parentId'),
      title: payload.title ?? 'Sans titre',
      icon: payload.icon ?? null
    });
    return this.serializePage(created);
  }

  async getPage(userId: string, id: string) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    page.lastOpenedAt = new Date();
    await page.save();
    return this.serializePage(page);
  }

  async updatePage(userId: string, id: string, payload: UpdateNotePageDto) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    if (payload.title !== undefined) page.title = payload.title || 'Sans titre';
    if (payload.icon !== undefined) page.icon = payload.icon;
    if (payload.coverUrl !== undefined) page.coverUrl = payload.coverUrl;
    if (payload.parentId !== undefined) page.parentId = this.toObjectId(payload.parentId, 'parentId');
    if (payload.isFavorite !== undefined) page.isFavorite = payload.isFavorite;
    if (payload.isArchived !== undefined) page.isArchived = payload.isArchived;
    await page.save();
    return this.serializePage(page);
  }

  async softDeletePage(userId: string, id: string) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    page.deletedAt = new Date();
    await page.save();
    return this.serializePage(page);
  }

  async restorePage(userId: string, id: string) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    page.deletedAt = null;
    await page.save();
    return this.serializePage(page);
  }

  async hardDeletePage(userId: string, id: string) {
    const pageId = this.toObjectId(id);
    const ownerId = this.toObjectId(userId);
    await Promise.all([
      this.blockModel.deleteMany({ userId: ownerId, pageId }).exec(),
      this.linkModel.deleteMany({ userId: ownerId, $or: [{ fromPageId: pageId }, { toPageId: pageId }] }).exec(),
      this.revisionModel.deleteMany({ userId: ownerId, pageId }).exec()
    ]);
    await this.pageModel.deleteOne({ _id: pageId, userId: ownerId }).exec();
    return { ok: true };
  }

  async listBlocks(userId: string, pageId: string) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(pageId), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    const blocks = await this.blockModel
      .find({ userId: this.toObjectId(userId), pageId: this.toObjectId(pageId) })
      .sort({ order: 1 })
      .exec();
    return blocks.map((b) => this.serializeBlock(b));
  }

  async createBlock(userId: string, pageId: string, payload: CreateNoteBlockDto) {
    await this.getPage(userId, pageId);
    const created = await this.blockModel.create({
      userId: this.toObjectId(userId),
      pageId: this.toObjectId(pageId),
      type: payload.type,
      order: payload.order ?? Date.now(),
      parentBlockId: this.toObjectId(payload.parentBlockId ?? null, 'parentBlockId'),
      props: payload.props ?? {},
      text: this.flattenText(payload.props ?? {})
    });
    return this.serializeBlock(created);
  }

  async updateBlock(userId: string, blockId: string, payload: UpdateNoteBlockDto) {
    const block = await this.blockModel.findOne({ _id: this.toObjectId(blockId), userId: this.toObjectId(userId) }).exec();
    if (!block) throw new NotFoundException('Block not found');
    if (payload.type !== undefined) block.type = payload.type;
    if (payload.props !== undefined) {
      block.props = payload.props;
      block.text = this.flattenText(payload.props);
    }
    if (payload.order !== undefined) block.order = payload.order;
    if (payload.parentBlockId !== undefined) {
      block.parentBlockId = this.toObjectId(payload.parentBlockId, 'parentBlockId');
    }
    await block.save();
    return this.serializeBlock(block);
  }

  async reorderBlocks(userId: string, payload: ReorderBlocksDto) {
    const owner = this.toObjectId(userId);
    const pageId = this.toObjectId(payload.pageId);
    await this.pageModel.findOne({ _id: pageId, userId: owner }).exec();
    const updates = payload.moves.map((move) => ({
      updateOne: {
        filter: { _id: this.toObjectId(move.blockId), userId: owner, pageId },
        update: {
          order: move.order,
          parentBlockId: this.toObjectId(move.parentBlockId ?? null, 'parentBlockId')
        }
      }
    }));
    if (updates.length) {
      await this.blockModel.bulkWrite(updates);
    }
    return { ok: true };
  }

  async deleteBlock(userId: string, blockId: string) {
    await this.blockModel.deleteOne({ _id: this.toObjectId(blockId), userId: this.toObjectId(userId) }).exec();
    return { ok: true };
  }

  async listBacklinks(userId: string, pageId: string) {
    const links = await this.linkModel.find({ userId: this.toObjectId(userId), toPageId: this.toObjectId(pageId) }).exec();
    const fromIds = links.map((l) => l.fromPageId);
    const pages = await this.pageModel.find({ _id: { $in: fromIds } }).exec();
    return pages.map((p) => this.serializePage(p));
  }

  async createLink(userId: string, payload: CreateNoteLinkDto) {
    const fromId = this.toObjectId(payload.fromPageId, 'fromPageId');
    const toId = this.toObjectId(payload.toPageId, 'toPageId');
    if (fromId.equals(toId)) throw new BadRequestException('Invalid link');
    await this.linkModel.updateOne(
      { userId: this.toObjectId(userId), fromPageId: fromId, toPageId: toId },
      { $setOnInsert: { userId: this.toObjectId(userId), fromPageId: fromId, toPageId: toId } },
      { upsert: true }
    );
    return { ok: true };
  }

  async deleteLink(userId: string, id: string) {
    await this.linkModel.deleteOne({ _id: this.toObjectId(id), userId: this.toObjectId(userId) }).exec();
    return { ok: true };
  }

  async search(userId: string, q: string) {
    const owner = this.toObjectId(userId);
    const pages = await this.pageModel.find({ userId: owner, $text: { $search: q } }).limit(20).exec();
    const blocks = await this.blockModel.find({ userId: owner, $text: { $search: q } }).limit(20).exec();
    return {
      pages: pages.map((p) => ({ pageId: p._id.toString(), title: p.title, icon: p.icon, updatedAt: p.updatedAt?.toISOString() })),
      blocks: blocks.map((b) => ({
        pageId: b.pageId.toString(),
        blockId: b._id.toString(),
        snippet: (b.text || '').slice(0, 200)
      }))
    };
  }

  async listTemplates(userId: string) {
    const templates = await this.templateModel.find({ userId: this.toObjectId(userId) }).sort({ createdAt: -1 }).exec();
    return templates.map((t) => ({
      id: t._id.toString(),
      name: t.name,
      pageSkeleton: t.pageSkeleton,
      createdAt: t.createdAt?.toISOString(),
      updatedAt: t.updatedAt?.toISOString()
    }));
  }

  async createTemplate(userId: string, payload: CreateNoteTemplateDto) {
    const created = await this.templateModel.create({
      userId: this.toObjectId(userId),
      name: payload.name,
      pageSkeleton: payload.pageSkeleton
    });
    return {
      id: created._id.toString(),
      name: created.name,
      pageSkeleton: created.pageSkeleton,
      createdAt: created.createdAt?.toISOString(),
      updatedAt: created.updatedAt?.toISOString()
    };
  }

  async createFromTemplate(userId: string, templateId: string, payload?: CreatePageFromTemplateDto) {
    const template = await this.templateModel.findOne({ _id: this.toObjectId(templateId), userId: this.toObjectId(userId) }).exec();
    if (!template) throw new NotFoundException('Template not found');
    const skeleton = template.pageSkeleton as { title?: string; icon?: string; blocks?: Array<Record<string, unknown>> };
    const page = await this.pageModel.create({
      userId: this.toObjectId(userId),
      title: skeleton?.title ?? 'Sans titre',
      icon: skeleton?.icon ?? null,
      parentId: this.toObjectId(payload?.parentId ?? null, 'parentId')
    });
    const blocks = (skeleton?.blocks ?? []).map((b, index) => ({
      userId: this.toObjectId(userId),
      pageId: page._id,
      type: (b['type'] as string) ?? 'paragraph',
      order: typeof b['order'] === 'number' ? b['order'] : index,
      parentBlockId: b['parentBlockTempId'] ? null : null,
      props: b['props'] ?? {},
      text: this.flattenText((b['props'] ?? {}) as Record<string, unknown>)
    }));
    if (blocks.length) {
      await this.blockModel.insertMany(blocks);
    }
    return this.serializePage(page);
  }

  async createRevision(userId: string, pageId: string, _payload: CreateNotePageRevisionDto) {
    const page = await this.pageModel.findOne({ _id: this.toObjectId(pageId), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    const blocks = await this.listBlocks(userId, pageId);
    const created = await this.revisionModel.create({
      userId: this.toObjectId(userId),
      pageId: this.toObjectId(pageId),
      snapshot: {
        title: page.title,
        icon: page.icon,
        blocks
      }
    });
    return { id: created._id.toString(), createdAt: created.createdAt?.toISOString() };
  }

  async listRevisions(userId: string, pageId: string) {
    const revisions = await this.revisionModel.find({ userId: this.toObjectId(userId), pageId: this.toObjectId(pageId) }).sort({ createdAt: -1 }).exec();
    return revisions.map((rev) => ({
      id: rev._id.toString(),
      createdAt: rev.createdAt?.toISOString()
    }));
  }

  async restoreRevision(userId: string, pageId: string, revId: string) {
    const rev = await this.revisionModel.findOne({ _id: this.toObjectId(revId), userId: this.toObjectId(userId), pageId: this.toObjectId(pageId) }).exec();
    if (!rev) throw new NotFoundException('Revision not found');
    const snapshot = rev.snapshot as { title?: string; icon?: string; blocks?: Array<Record<string, unknown>> };
    const page = await this.pageModel.findOne({ _id: this.toObjectId(pageId), userId: this.toObjectId(userId) }).exec();
    if (!page) throw new NotFoundException('Page not found');
    if (snapshot.title !== undefined) page.title = snapshot.title;
    if (snapshot.icon !== undefined) page.icon = snapshot.icon;
    await page.save();
    await this.blockModel.deleteMany({ userId: this.toObjectId(userId), pageId: this.toObjectId(pageId) }).exec();
    const blocks = (snapshot.blocks ?? []).map((b, index) => ({
      userId: this.toObjectId(userId),
      pageId: this.toObjectId(pageId),
      type: (b['type'] as string) ?? 'paragraph',
      order: typeof b['order'] === 'number' ? b['order'] : index,
      parentBlockId: this.toObjectId(b['parentBlockId'] as string | null, 'parentBlockId'),
      props: b['props'] ?? {},
      text: this.flattenText((b['props'] ?? {}) as Record<string, unknown>)
    }));
    if (blocks.length) await this.blockModel.insertMany(blocks);
    return this.serializePage(page);
  }

  async createShare(userId: string, pageId: string, body: { expiresAt?: string; allowDownload?: boolean }) {
    await this.getPage(userId, pageId);
    const payload: CreateShareDto = {
      targetType: 'note_page',
      targetId: pageId,
      expiresAt: body.expiresAt,
      allowDownload: body.allowDownload ?? false,
      allowPreview: true,
      visibility: 'link'
    };
    return this.sharesService.createShare(userId, payload);
  }

  async listSharesForPage(userId: string, pageId: string) {
    await this.getPage(userId, pageId);
    const result = await this.sharesService.listShares(userId, { targetType: 'note_page' as any });
    return result.items.filter((item) => item.targetId === pageId);
  }
}
