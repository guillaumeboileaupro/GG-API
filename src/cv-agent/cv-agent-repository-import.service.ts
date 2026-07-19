import { ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { CvAgentSourceKind } from './schemas/cv-agent-source.schema';
import { CvAgentSourceService, ImportedCvAgentSource } from './cv-agent-source.service';

type GitHubTreeItem = {
  path?: string;
  type?: string;
  size?: number;
};

type GitHubTreeResponse = {
  sha?: string;
  tree?: GitHubTreeItem[];
  truncated?: boolean;
};

type GitHubCommitResponse = { sha?: string };

@Injectable()
export class CvAgentRepositoryImportService {
  private readonly logger = new Logger(CvAgentRepositoryImportService.name);

  constructor(
    private readonly sourceService: CvAgentSourceService,
    private readonly usersService: UsersService
  ) {}

  async syncForUser(userId: string) {
    await this.assertPrivateOwner(userId);
    const repository = String(process.env.CV_AGENT_SOURCE_REPOSITORY || 'guillaumeboileaupro/CV').trim();
    const branch = String(process.env.CV_AGENT_SOURCE_BRANCH || 'main').trim();
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      throw new ServiceUnavailableException('cv_agent_source_repository_invalid');
    }

    const commit = await this.githubJson<GitHubCommitResponse>(
      `https://api.github.com/repos/${repository}/commits/${encodeURIComponent(branch)}`
    );
    const commitSha = String(commit.sha || '').trim();
    if (!commitSha) throw new ServiceUnavailableException('cv_agent_source_commit_missing');

    const tree = await this.githubJson<GitHubTreeResponse>(
      `https://api.github.com/repos/${repository}/git/trees/${commitSha}?recursive=1`
    );
    if (tree.truncated) throw new ServiceUnavailableException('cv_agent_source_tree_truncated');

    const entries = (tree.tree || []).filter((item) =>
      item.type === 'blob'
      && typeof item.path === 'string'
      && this.isImportable(item.path, Number(item.size || 0))
    );
    const sources: ImportedCvAgentSource[] = [];
    for (let offset = 0; offset < entries.length; offset += 8) {
      const batch = entries.slice(offset, offset + 8);
      const imported = await Promise.all(batch.map(async (entry) => {
        const path = String(entry.path);
        const response = await fetch(
          `https://raw.githubusercontent.com/${repository}/${commitSha}/${path.split('/').map(encodeURIComponent).join('/')}`,
          { headers: { 'User-Agent': 'GG-CV-Agent' } }
        );
        if (!response.ok) throw new ServiceUnavailableException(`cv_agent_source_fetch_failed:${path}`);
        const content = await response.text();
        return {
          repository,
          branch,
          commitSha,
          path,
          kind: this.kind(path),
          content,
          metadata: { size: content.length }
        } satisfies ImportedCvAgentSource;
      }));
      sources.push(...imported);
    }

    await this.sourceService.replaceSnapshot(userId, sources);
    this.logger.log(`Imported ${sources.length} CV repository sources for the configured owner.`);
    return this.sourceService.status(userId);
  }

  private async assertPrivateOwner(userId: string): Promise<void> {
    const ownerEmail = String(process.env.CV_AGENT_PRIVATE_OWNER_EMAIL || '').trim().toLowerCase();
    if (!ownerEmail) throw new ForbiddenException('cv_agent_private_owner_not_configured');
    const user = await this.usersService.findById(userId);
    if (user.email.toLowerCase() !== ownerEmail) {
      throw new ForbiddenException('cv_agent_private_knowledge_forbidden');
    }
  }

  private async githubJson<T>(url: string): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'GG-CV-Agent',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    const token = String(process.env.CV_AGENT_SOURCE_GITHUB_TOKEN || '').trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new ServiceUnavailableException(`cv_agent_source_github_failed:${response.status}`);
    }
    return await response.json() as T;
  }

  private isImportable(path: string, size: number): boolean {
    const lower = path.toLowerCase();
    if (size > 750_000) return false;
    if (lower.includes('/_agent_preview/') || lower.startsWith('applications/_agent_preview/')) return false;
    if (lower.endsWith('.env') || lower.includes('/.env')) return false;
    if (/\.(pdf|png|jpe?g|gif|webp|sqlite3?|db|zip|tar|gz|pyc)$/i.test(lower)) return false;
    if (['makefile', 'readme', 'license'].includes(lower)) return true;
    return /\.(py|ya?ml|json|md|tex|toml|txt|ini|cfg|mjs|sh|gitignore)$/i.test(lower);
  }

  private kind(path: string): CvAgentSourceKind {
    const lower = path.toLowerCase();
    if (lower.startsWith('profile/')) return 'profile';
    if (/^applications\/.+\/cv[^/]*\.tex$/i.test(path)) return 'historical_cv';
    if (lower.startsWith('templates/') || lower.startsWith('applications/_shared/')) return 'template';
    if (lower.startsWith('tests/')) return 'test';
    if (lower.startsWith('job_agent/') || lower.startsWith('scripts/')) return 'behavior';
    if (lower.startsWith('docs/') || lower.endsWith('.md') || lower === 'readme') return 'documentation';
    return 'other';
  }
}
