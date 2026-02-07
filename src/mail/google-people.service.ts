import { Injectable, UnauthorizedException } from '@nestjs/common';
import { google, people_v1 } from 'googleapis';
import { GoogleMailAuthService } from './google.service';

type GooglePeopleContactDto = {
  name: string;
  emails: string[];
  phones: string[];
};

@Injectable()
export class GooglePeopleService {
  constructor(private readonly googleAuth: GoogleMailAuthService) {}

  async listContacts(ownerId: string, max = 50): Promise<GooglePeopleContactDto[]> {
    const { client, scopes } = await this.googleAuth.getAuthorizedClient(ownerId);
    this.assertPeopleScope(scopes);

    const people = google.people({ version: 'v1', auth: client });
    const pageSize = Math.max(1, Math.min(200, max || 50));
    const response = await people.people.connections.list({
      resourceName: 'people/me',
      personFields: 'names,emailAddresses,phoneNumbers',
      pageSize
    });

    return (response.data.connections ?? [])
      .map((person: people_v1.Schema$Person) => ({
        name: person.names?.[0]?.displayName || '',
        emails: (person.emailAddresses ?? [])
          .map((entry) => entry.value || '')
          .filter(Boolean),
        phones: (person.phoneNumbers ?? [])
          .map((entry) => entry.value || '')
          .filter(Boolean)
      }))
      .filter((contact) => Boolean(contact.name || contact.emails.length || contact.phones.length));
  }

  private assertPeopleScope(scopes?: string[]) {
    const values = scopes ?? [];
    const hasScope = values.some((scope) =>
      scope.includes('/auth/contacts.readonly') || scope.includes('/auth/contacts')
    );
    if (!hasScope) {
      throw new UnauthorizedException('Google People scope missing. Reconnect Google.');
    }
  }
}
