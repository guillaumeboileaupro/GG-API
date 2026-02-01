import { BadRequestException, GoneException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'crypto';
import { Photo, PhotoDocument } from '../photos/schemas/photo.schema';
import { Share, ShareDocument } from './schemas/share.schema';
import { DriveService } from '../drive/drive.service';
import { FileItem, FileDocument } from '../drive/schemas/file.schema';
import { Album, AlbumDocument } from '../albums/schemas/album.schema';
import { Note, NoteDocument } from '../notes/schemas/note.schema';
import { CalendarEvent, CalendarEventDocument } from '../calendar/schemas/calendar-event.schema';
import { NotePage, NotePageDocument } from '../notes/schemas/note-page.schema';
import { NoteBlock, NoteBlockDocument } from '../notes/schemas/note-block.schema';
import { CreateShareDto, ShareTargetType } from './dto/create-share.dto';
import { PatchShareDto } from './dto/patch-share.dto';
import { ListSharesDto, ShareState } from './dto/list-shares.dto';

@Injectable()
export class SharesService {
  constructor(
    @InjectModel(Share.name) private readonly shareModel: Model<ShareDocument>,
    @InjectModel(Photo.name) private readonly photoModel: Model<PhotoDocument>,
    @InjectModel(FileItem.name) private readonly fileModel: Model<FileDocument>,
    @InjectModel(Album.name) private readonly albumModel: Model<AlbumDocument>,
    @InjectModel(Note.name) private readonly noteModel: Model<NoteDocument>,
    @InjectModel(CalendarEvent.name) private readonly eventModel: Model<CalendarEventDocument>,
    @InjectModel(NotePage.name) private readonly pageModel: Model<NotePageDocument>,
    @InjectModel(NoteBlock.name) private readonly blockModel: Model<NoteBlockDocument>,
    private readonly driveService: DriveService
  ) {}

  async listShares(ownerUserId: string, query: ListSharesDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));
    const now = new Date();
    const filter: Record<string, unknown> = { ownerUserId: new Types.ObjectId(ownerUserId) };
    if (query.targetType) filter.targetType = query.targetType;
    if (query.state === ShareState.Active) {
      filter.revokedAt = null;
      filter.$or = [{ expiresAt: null }, { expiresAt: { $gt: now } }];
    }
    if (query.state === ShareState.Expired) {
      filter.revokedAt = null;
      filter.expiresAt = { $lte: now };
    }
    if (query.state === ShareState.Revoked) {
      filter.revokedAt = { $ne: null };
    }
    const search = query.q?.trim();

    const effectivePage = search ? 1 : page;
    const effectivePageSize = search ? Math.max(pageSize, 200) : pageSize;

    const [items, total] = await Promise.all([
      this.shareModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((effectivePage - 1) * effectivePageSize)
        .limit(effectivePageSize)
        .exec(),
      this.shareModel.countDocuments(filter).exec()
    ]);

    const enriched = await Promise.all(
      items.map(async (share) => {
        const title = await this.resolveTargetTitle(share);
        return this.toShareDto(share, title);
      })
    );

    const filtered = search
      ? enriched.filter(
          (item) =>
            item.token.toLowerCase().includes(search.toLowerCase()) ||
            (item as { targetTitle?: string }).targetTitle?.toLowerCase().includes(search.toLowerCase())
        )
      : enriched;

    return {
      items: filtered,
      page: effectivePage,
      pageSize: effectivePageSize,
      total: search ? filtered.length : total
    };
  }

  async createShare(ownerUserId: string, body: CreateShareDto) {
    await this.assertTargetExists(ownerUserId, body.targetType, body.targetId);

    const created = new this.shareModel({
      token: this.generateToken(),
      ownerUserId: new Types.ObjectId(ownerUserId),
      targetType: body.targetType,
      targetId: body.targetId,
      visibility: body.visibility ?? 'link',
      allowDownload: body.allowDownload ?? true,
      allowPreview: body.allowPreview ?? true,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      revokedAt: null
    });
    const saved = await created.save();
    return this.toShareDto(saved, await this.resolveTargetTitle(saved));
  }

  async patchShare(ownerUserId: string, id: string, body: PatchShareDto) {
    const share = await this.shareModel.findOne({ _id: id, ownerUserId: new Types.ObjectId(ownerUserId) }).exec();
    if (!share) throw new NotFoundException('Share not found');
    if (body.visibility !== undefined) share.visibility = body.visibility;
    if (body.allowDownload !== undefined) share.allowDownload = body.allowDownload;
    if (body.allowPreview !== undefined) share.allowPreview = body.allowPreview;
    if (body.expiresAt !== undefined) {
      share.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    }
    await share.save();
    return this.toShareDto(share, await this.resolveTargetTitle(share));
  }

  async revokeShare(ownerUserId: string, id: string) {
    const share = await this.shareModel.findOne({ _id: id, ownerUserId: new Types.ObjectId(ownerUserId) }).exec();
    if (!share) throw new NotFoundException('Share not found');
    share.revokedAt = new Date();
    await share.save();
    return { ok: true };
  }

  async resolvePublicShare(token: string) {
    const share = await this.getShareByToken(token);
    this.assertPublicShareActive(share);

    if (share.targetType === 'asset') {
      const file = await this.fileModel
        .findOne({ _id: this.toObjectId(share.targetId, 'asset'), ownerId: share.ownerUserId, deletedAt: null })
        .exec();
      if (!file) throw new NotFoundException('Asset not found');
      return {
        targetType: 'asset',
        target: {
          assetId: file._id.toString(),
          filename: file.name,
          mimeType: file.mimeType,
          size: file.size ?? 0,
          previewUrl: share.allowPreview && file.mimeType.startsWith('image/')
            ? `/public/shares/${share.token}/asset/${file._id.toString()}/preview`
            : undefined,
          downloadUrl: share.allowDownload
            ? `/public/shares/${share.token}/asset/${file._id.toString()}/download`
            : undefined
        },
        allowDownload: share.allowDownload,
        allowPreview: share.allowPreview,
        expiresAt: share.expiresAt?.toISOString()
      };
    }

    if (share.targetType === 'album') {
      const album = await this.albumModel
        .findOne({ _id: this.toObjectId(share.targetId, 'album'), ownerId: share.ownerUserId })
        .exec();
      if (!album) throw new NotFoundException('Album not found');
      const photos = await this.photoModel
        .find({ _id: { $in: album.photoIds }, isDeleted: { $ne: true } })
        .limit(100)
        .exec();
      const items = photos.map((photo) => {
        const assetId = photo.fileId.toString();
        return {
          assetId,
          previewUrl: share.allowPreview
            ? `/public/shares/${share.token}/asset/${assetId}/preview`
            : undefined
        };
      });
      return {
        targetType: 'album',
        target: {
          title: album.name,
          items,
          count: album.photoIds.length
        },
        allowDownload: share.allowDownload,
        allowPreview: share.allowPreview,
        expiresAt: share.expiresAt?.toISOString()
      };
    }

    if (share.targetType === 'note') {
      const note = await this.noteModel
        .findOne({ _id: this.toObjectId(share.targetId, 'note'), userId: share.ownerUserId, deletedAt: null })
        .exec();
      if (!note) throw new NotFoundException('Note not found');
      return {
        targetType: 'note',
        target: {
          id: note._id.toString(),
          title: note.title,
          content: note.content,
          contentType: note.contentType,
          updatedAt: note.updatedAt?.toISOString()
        },
        allowDownload: false,
        allowPreview: true,
        expiresAt: share.expiresAt?.toISOString()
      };
    }

    if (share.targetType === 'note_page') {
      const page = await this.pageModel
        .findOne({ _id: this.toObjectId(share.targetId, 'page'), userId: share.ownerUserId, deletedAt: null })
        .exec();
      if (!page) throw new NotFoundException('Page not found');
      const blocks = await this.blockModel
        .find({ userId: share.ownerUserId, pageId: page._id })
        .sort({ order: 1 })
        .exec();
      return {
        targetType: 'note_page',
        target: {
          title: page.title,
          icon: page.icon,
          blocks: blocks.map((b) => ({
            id: b._id.toString(),
            type: b.type,
            order: b.order,
            parentBlockId: b.parentBlockId ? b.parentBlockId.toString() : null,
            props: b.props ?? {}
          }))
        },
        allowDownload: share.allowDownload,
        allowPreview: true,
        expiresAt: share.expiresAt?.toISOString()
      };
    }

    if (share.targetType === 'calendar_event') {
      const event = await this.eventModel
        .findOne({ _id: this.toObjectId(share.targetId, 'event'), userId: share.ownerUserId })
        .exec();
      if (!event) throw new NotFoundException('Event not found');
      return {
        targetType: 'calendar_event',
        target: {
          id: event._id.toString(),
          title: event.title,
          description: event.description,
          startAt: event.startAt.toISOString(),
          endAt: event.endAt.toISOString(),
          allDay: event.allDay,
          timezone: event.timezone,
          location: event.location,
          visibility: event.visibility
        },
        allowDownload: false,
        allowPreview: true,
        expiresAt: share.expiresAt?.toISOString()
      };
    }

    if (share.targetType === 'cv') {
      throw new NotFoundException('CV not found');
    }

    throw new NotFoundException('Share target not supported');
  }

  async getSharedAssetFile(token: string, assetId: string, mode: 'preview' | 'download') {
    const share = await this.getShareByToken(token);
    this.assertPublicShareActive(share);
    if (mode === 'download' && !share.allowDownload) throw new UnauthorizedException('Download disabled');
    if (mode === 'preview' && !share.allowPreview) throw new UnauthorizedException('Preview disabled');

    if (share.targetType === 'asset') {
      if (share.targetId !== assetId) throw new NotFoundException('Asset not found');
    } else if (share.targetType === 'album') {
      const album = await this.albumModel
        .findOne({ _id: this.toObjectId(share.targetId, 'album'), ownerId: share.ownerUserId })
        .exec();
      if (!album) throw new NotFoundException('Album not found');
      const photo = await this.photoModel
        .findOne({ fileId: this.toObjectId(assetId, 'asset'), _id: { $in: album.photoIds } })
        .exec();
      if (!photo) throw new NotFoundException('Asset not found');
    } else {
      throw new NotFoundException('Asset not available');
    }

    const file = await this.fileModel
      .findOne({ _id: this.toObjectId(assetId, 'asset'), ownerId: share.ownerUserId, deletedAt: null })
      .exec();
    if (!file) throw new NotFoundException('Asset not found');
    return { filePath: file.storageKey, mimeType: file.mimeType };
  }

  async getNotePageMarkdown(token: string) {
    const share = await this.getShareByToken(token);
    this.assertPublicShareActive(share);
    if (share.targetType !== 'note_page') throw new NotFoundException('Note page not shared');
    if (!share.allowDownload) throw new UnauthorizedException('Download disabled');
    const page = await this.pageModel
      .findOne({ _id: this.toObjectId(share.targetId, 'page'), userId: share.ownerUserId, deletedAt: null })
      .exec();
    if (!page) throw new NotFoundException('Page not found');
    const blocks = await this.blockModel
      .find({ userId: share.ownerUserId, pageId: page._id })
      .sort({ order: 1 })
      .exec();
    const lines = [`# ${page.title}`];
    for (const block of blocks) {
      const text = this.extractBlockText(block.props);
      switch (block.type) {
        case 'heading1':
          lines.push(`# ${text}`);
          break;
        case 'heading2':
          lines.push(`## ${text}`);
          break;
        case 'heading3':
          lines.push(`### ${text}`);
          break;
        case 'bulleted_list':
          lines.push(`- ${text}`);
          break;
        case 'numbered_list':
          lines.push(`1. ${text}`);
          break;
        case 'todo':
          lines.push(`- [${block.props?.['checked'] ? 'x' : ' '}] ${text}`);
          break;
        case 'quote':
          lines.push(`> ${text}`);
          break;
        case 'code':
          lines.push('```');
          lines.push(text);
          lines.push('```');
          break;
        case 'divider':
          lines.push('---');
          break;
        default:
          lines.push(text);
      }
    }
    return lines.join('\n');
  }

  private extractBlockText(props?: Record<string, unknown>) {
    if (!props) return '';
    if (Array.isArray(props['richText'])) {
      return (props['richText'] as Array<{ text: string }>).map((r) => r.text).join('');
    }
    if (Array.isArray(props['title'])) {
      return (props['title'] as Array<{ text: string }>).map((r) => r.text).join('');
    }
    if (typeof props['text'] === 'string') return props['text'] as string;
    return '';
  }

  private generateToken() {
    return randomBytes(24).toString('base64url');
  }

  private async getShareByToken(token: string) {
    const share = await this.shareModel.findOne({ token, visibility: 'link' }).exec();
    if (!share) throw new NotFoundException('Share not found');
    return share;
  }

  private assertPublicShareActive(share: ShareDocument) {
    if (share.revokedAt) {
      throw new GoneException({ code: 'revoked', message: 'Share revoked' });
    }
    if (share.expiresAt && share.expiresAt <= new Date()) {
      throw new GoneException({ code: 'expired', message: 'Share expired' });
    }
  }

  private async assertTargetExists(ownerUserId: string, targetType: ShareTargetType, targetId: string) {
    const owner = new Types.ObjectId(ownerUserId);
    if (targetType === ShareTargetType.Asset) {
      const file = await this.fileModel
        .findOne({ _id: this.toObjectId(targetId, 'asset'), ownerId: owner, deletedAt: null })
        .exec();
      if (!file) throw new NotFoundException('Asset not found');
      return;
    }
    if (targetType === ShareTargetType.Album) {
      const album = await this.albumModel.findOne({ _id: this.toObjectId(targetId, 'album'), ownerId: owner }).exec();
      if (!album) throw new NotFoundException('Album not found');
      return;
    }
    if (targetType === ShareTargetType.Note) {
      const note = await this.noteModel
        .findOne({ _id: this.toObjectId(targetId, 'note'), userId: owner, deletedAt: null })
        .exec();
      if (!note) throw new NotFoundException('Note not found');
      return;
    }
    if (targetType === ShareTargetType.NotePage) {
      const page = await this.pageModel
        .findOne({ _id: this.toObjectId(targetId, 'page'), userId: owner, deletedAt: null })
        .exec();
      if (!page) throw new NotFoundException('Page not found');
      return;
    }
    if (targetType === ShareTargetType.CalendarEvent) {
      const event = await this.eventModel
        .findOne({ _id: this.toObjectId(targetId, 'event'), userId: owner })
        .exec();
      if (!event) throw new NotFoundException('Event not found');
      return;
    }
    if (targetType === ShareTargetType.Cv) {
      throw new NotFoundException('CV not found');
    }
    throw new BadRequestException('Unknown target type');
  }

  private async resolveTargetTitle(share: ShareDocument) {
    if (share.targetType === 'asset') {
      const file = Types.ObjectId.isValid(share.targetId) ? await this.fileModel.findById(share.targetId).exec() : null;
      return file?.name ?? 'Asset';
    }
    if (share.targetType === 'album') {
      const album = Types.ObjectId.isValid(share.targetId) ? await this.albumModel.findById(share.targetId).exec() : null;
      return album?.name ?? 'Album';
    }
    if (share.targetType === 'note') {
      const note = Types.ObjectId.isValid(share.targetId) ? await this.noteModel.findById(share.targetId).exec() : null;
      return note?.title ?? 'Note';
    }
    if (share.targetType === 'note_page') {
      const page = Types.ObjectId.isValid(share.targetId) ? await this.pageModel.findById(share.targetId).exec() : null;
      return page?.title ?? 'Page';
    }
    if (share.targetType === 'calendar_event') {
      const event = Types.ObjectId.isValid(share.targetId) ? await this.eventModel.findById(share.targetId).exec() : null;
      return event?.title ?? 'Event';
    }
    if (share.targetType === 'cv') {
      return 'CV';
    }
    return 'Share';
  }

  private toShareDto(share: ShareDocument, targetTitle?: string) {
    return {
      id: share._id.toString(),
      ownerUserId: share.ownerUserId.toString(),
      token: share.token,
      targetType: share.targetType,
      targetId: share.targetId,
      visibility: share.visibility,
      allowDownload: share.allowDownload ?? true,
      allowPreview: share.allowPreview ?? true,
      publicUrl: `/s/${share.token}`,
      expiresAt: share.expiresAt?.toISOString(),
      revokedAt: share.revokedAt?.toISOString(),
      createdAt: share.createdAt?.toISOString(),
      updatedAt: share.updatedAt?.toISOString(),
      targetTitle
    };
  }

  private toObjectId(id: string, label: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} id`);
    }
    return new Types.ObjectId(id);
  }
}
