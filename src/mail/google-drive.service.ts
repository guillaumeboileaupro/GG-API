import { Injectable, UnauthorizedException } from '@nestjs/common';
import { drive_v3, google } from 'googleapis';
import { GoogleMailAuthService } from './google.service';

type GoogleDriveFileDto = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: number;
};

@Injectable()
export class GoogleDriveService {
  constructor(private readonly googleAuth: GoogleMailAuthService) {}

  async listFiles(ownerId: string, folderId = 'root'): Promise<GoogleDriveFileDto[]> {
    const { client, scopes } = await this.googleAuth.getAuthorizedClient(ownerId);
    this.assertDriveScope(scopes);

    const drive = google.drive({ version: 'v3', auth: client });
    const parent = (folderId || 'root').trim() || 'root';
    const escapedParent = parent.replace(/'/g, "\\'");

    const response = await drive.files.list({
      q: `'${escapedParent}' in parents and trashed = false`,
      pageSize: 100,
      fields: 'files(id,name,mimeType,modifiedTime,size)',
      orderBy: 'folder,name'
    });

    return (response.data.files ?? []).map((file: drive_v3.Schema$File) => ({
      id: file.id || '',
      name: file.name || '',
      mimeType: file.mimeType || '',
      modifiedTime: file.modifiedTime ?? undefined,
      size: file.size ? Number(file.size) : undefined
    })).filter((file) => file.id);
  }

  private assertDriveScope(scopes?: string[]) {
    const values = scopes ?? [];
    const hasScope = values.some((scope) =>
      scope.includes('/auth/drive.metadata.readonly') ||
      scope.includes('/auth/drive.readonly') ||
      scope.includes('/auth/drive')
    );
    if (!hasScope) {
      throw new UnauthorizedException('Google Drive scope missing. Reconnect Google.');
    }
  }
}
