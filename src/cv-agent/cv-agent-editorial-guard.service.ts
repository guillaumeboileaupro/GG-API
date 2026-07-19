import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CvAgentDraft } from './cv-agent-generator.service';
import { CvAgentHistoricalReference } from './cv-agent-corpus';

@Injectable()
export class CvAgentEditorialGuardService {
  validate(draft: CvAgentDraft, references: CvAgentHistoricalReference[]): void {
    if (references.length < 3) {
      throw new ServiceUnavailableException('cv_agent_historical_references_missing');
    }
    const sizes = references.map((reference) => reference.textSize).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 0;
    const candidateSize = this.textSize(draft.cv);
    const minimum = Math.max(2600, Math.floor(median * 0.6));
    if (candidateSize < minimum) {
      throw new ServiceUnavailableException(
        `cv_agent_editorial_density_too_low:${candidateSize}/${minimum}`
      );
    }

    this.minimum('tagline', draft.cv.tagline, 35);
    this.minimum('profileSummary', draft.cv.profileSummary, 110);
    this.minimum('profilePositioning', draft.cv.profilePositioning, 110);
    draft.cv.profileBullets.forEach((value, index) => this.minimum(`profileBullet.${index}`, value, 45));
    draft.cv.targetRoleFit.forEach((value, index) => this.minimum(`targetRoleFit.${index}`, value, 45));
    for (const experience of draft.cv.experiences) {
      this.minimum(`${experience.sourceId}.context`, experience.context, 80);
      this.minimum(`${experience.sourceId}.objective`, experience.objective, 70);
      experience.bullets.forEach((value, index) => this.minimum(`${experience.sourceId}.bullet.${index}`, value, 45));
    }
    for (const project of draft.cv.projects) {
      this.minimum(`${project.title}.description`, project.description, 75);
      this.minimum(`${project.title}.role`, project.role, 35);
      this.minimum(`${project.title}.skills`, project.skills, 30);
    }

    const bullets = draft.cv.experiences.flatMap((experience) => experience.bullets);
    const normalized = bullets.map((bullet) => bullet.toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ').trim());
    if (new Set(normalized).size !== normalized.length) {
      throw new ServiceUnavailableException('cv_agent_duplicate_experience_bullet');
    }
  }

  private minimum(label: string, value: string, minimum: number): void {
    const length = value.replace(/\s+/g, ' ').trim().length;
    if (length < minimum) {
      throw new ServiceUnavailableException(`cv_agent_editorial_field_too_short:${label}:${length}/${minimum}`);
    }
  }

  private textSize(value: unknown, key = ''): number {
    if (Array.isArray(value)) return value.reduce((sum, item) => sum + this.textSize(item, key), 0);
    if (value && typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>)
        .filter(([name]) => name !== 'sourceId')
        .reduce((sum, [name, item]) => sum + this.textSize(item, name), 0);
    }
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().length : 0;
  }
}
