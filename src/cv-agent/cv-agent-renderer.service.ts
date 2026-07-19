import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CvAgentDraft } from './cv-agent-generator.service';

type JsonRecord = Record<string, unknown>;

type SourceExperience = {
  sourceId: string;
  company: string;
  role: string;
  startDate: string;
  endDate: string | null;
  location: string;
};

const CV_TEMPLATE = String.raw`\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}
\geometry{left=1.25cm,right=1.25cm,top=.5cm,bottom=1cm,columnsep=1.2cm}
\usepackage{paracol}
\usepackage{fontawesome5}
\usepackage{hyperref}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[rm]{roboto}
\usepackage[defaultsans]{lato}
\renewcommand{\familydefault}{\sfdefault}
\definecolor{SlateGrey}{HTML}{2E2E2E}
\definecolor{LightGrey}{HTML}{666666}
\definecolor{DarkPastelRed}{HTML}{8AC0D9}
\definecolor{PastelRed}{HTML}{00B0DA}
\definecolor{GoldenEarth}{HTML}{B4AD0C}
\colorlet{name}{black}
\colorlet{tagline}{PastelRed}
\colorlet{heading}{DarkPastelRed}
\colorlet{headingrule}{GoldenEarth}
\colorlet{subheading}{PastelRed}
\colorlet{accent}{PastelRed}
\colorlet{emphasis}{SlateGrey}
\colorlet{body}{LightGrey}
\renewcommand{\namefont}{\Huge\rmfamily\bfseries}
\renewcommand{\personalinfofont}{\footnotesize}
\renewcommand{\cvsectionfont}{\LARGE\rmfamily\bfseries}
\renewcommand{\cvsubsectionfont}{\large\bfseries}
\renewcommand{\cvItemMarker}{{\small\textbullet}}
\renewcommand{\cvRatingMarker}{\faCircle}
\emergencystretch=3em
\hfuzz=60pt
\hbadness=9999
\sloppy
\begin{document}
\name{%%NAME%%}
\tagline{%%TAGLINE%%}
\personalinfo{%%PERSONAL_INFO%%}
\makecvheader
\vspace{-0.3cm}
\AtBeginEnvironment{itemize}{\small}
\columnratio{0.64}
\begin{paracol}{2}
\cvsection{Experience}
%%EXPERIENCE%%
\switchcolumn
\cvsection{Profile}
%%PROFILE%%
\cvsection{Target Role Fit}
%%TARGET_FIT%%
\cvsection{Languages}
%%LANGUAGES%%
\cvsection{Education}
%%EDUCATION%%
\cvsection{Professional Training}
%%TRAINING%%
\end{paracol}
\cvsection{Projects}
%%PROJECTS%%
\cvsection{Compétences clés}
%%SKILLS%%
\end{document}
`;

@Injectable()
export class CvAgentRendererService {
  renderCv(profile: JsonRecord, draft: CvAgentDraft): string {
    const identity = this.asRecord(profile.identity);
    const sources = this.sourceExperiences(profile);
    const sourceIndex = new Map(sources.map((source) => [source.sourceId, source]));
    const orderedExperiences = this.byReverseChronology(draft.cv.experiences, sourceIndex);
    const orderedProjects = this.byReverseChronology(draft.cv.projects, sourceIndex);
    const replacements: Record<string, string> = {
      NAME: this.escape(this.asString(identity.fullName) || 'BOILEAU Guillaume'),
      TAGLINE: this.escape(draft.cv.tagline),
      PERSONAL_INFO: this.personalInfo(identity),
      EXPERIENCE: orderedExperiences.map((item) => {
        const source = sourceIndex.get(item.sourceId);
        if (!source) throw new ServiceUnavailableException('cv_agent_unknown_experience_source');
        return [
          `\\cvevent{\\textbf{${this.escape(source.role)}}}{${this.escape(this.employer(item.sourceId, source.company))}}{${this.escape(this.period(source.startDate, source.endDate))}}{${this.escape(source.location)}}`,
          `\\textbf{Contexte :} ${this.escape(item.context)}`,
          `\\textbf{Objectif :} ${this.escape(item.objective)}`,
          this.itemize(item.bullets)
        ].join('\n\n');
      }).join('\n\n\\divider\n\n'),
      PROFILE: [
        `\\textbf{${this.escape(draft.cv.profileSummary)}}`,
        this.escape(draft.cv.profilePositioning),
        this.itemize(draft.cv.profileBullets)
      ].join('\n\n'),
      TARGET_FIT: this.itemize(draft.cv.targetRoleFit),
      LANGUAGES: this.languages(profile),
      EDUCATION: this.education(profile),
      TRAINING: this.training(profile),
      PROJECTS: orderedProjects.map((project) => {
        const source = sourceIndex.get(project.sourceId);
        if (!source) throw new ServiceUnavailableException('cv_agent_unknown_project_source');
        return [
          `\\cvevent{${this.escape(project.title)}}{${this.escape(this.employer(project.sourceId, source.company))}}{${this.escape(this.period(source.startDate, source.endDate))}}{}`,
          this.escape(project.description),
          `\\textbf{Rôle :} ${this.escape(project.role)}`,
          `\\textbf{Compétences mobilisées :} ${this.escape(project.skills)}`
        ].join('\n\n');
      }).join('\n\n\\divider\n\n'),
      SKILLS: draft.cv.skillGroups.map((group) => [
        `\\cvsubsection{${this.escape(group.title)}}`,
        '{\\small',
        group.skills.map((skill) => `\\cvtag{${this.escape(skill)}}`).join('\n'),
        '}'
      ].join('\n')).join('\n\n\\divider\\smallskip\n\\vspace{-.3cm}\n\n')
    };

    let output = CV_TEMPLATE;
    for (const [key, value] of Object.entries(replacements)) {
      output = output.replace(`%%${key}%%`, value);
    }
    if (/%%[A-Z_]+%%/.test(output)) throw new ServiceUnavailableException('cv_agent_template_incomplete');
    this.validateSectionOrder(output);
    return `${output.trim()}\n`;
  }

  renderLetter(profile: JsonRecord, company: string, role: string, body: string, language: 'fr' | 'en'): string {
    const identity = this.asRecord(profile.identity);
    const fullName = this.asString(identity.fullName) || 'Guillaume Boileau';
    const location = this.asString(identity.location);
    const email = this.asString(identity.email);
    const phone = this.asString(identity.phone);
    const subject = language === 'fr' ? `Candidature — ${role}` : `Application — ${role}`;
    const greeting = language === 'fr' ? 'Madame, Monsieur,' : 'Dear Hiring Team,';
    const closing = language === 'fr' ? 'Cordialement,' : 'Sincerely,';
    const paragraphs = body.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
    return String.raw`\documentclass[10pt,a4paper,ragged2e,withhyper]{altacv}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\geometry{left=1.65cm,right=1.65cm,top=1.25cm,bottom=1.35cm}
\usepackage[rm]{roboto}
\usepackage[defaultsans]{lato}
\usepackage{parskip}
\usepackage{hyperref}
\hypersetup{hidelinks}
\renewcommand{\familydefault}{\sfdefault}
\definecolor{SlateGrey}{HTML}{2E2E2E}
\definecolor{LightGrey}{HTML}{666666}
\definecolor{DarkPastelRed}{HTML}{8AC0D9}
\definecolor{PastelRed}{HTML}{00B0DA}
\definecolor{GoldenEarth}{HTML}{B4AD0C}
\colorlet{name}{black}
\colorlet{heading}{DarkPastelRed}
\colorlet{headingrule}{GoldenEarth}
\colorlet{accent}{PastelRed}
\colorlet{emphasis}{SlateGrey}
\colorlet{body}{LightGrey}
\begin{document}
\name{${this.escape(fullName)}}
\tagline{${this.escape(subject)}}
\personalinfo{${[
      email ? `\\email{${this.escape(email)}}` : '',
      phone ? `\\phone{${this.escape(phone)}}` : '',
      location ? `\\location{${this.escape(location)}}` : ''
    ].filter(Boolean).join('\n  ')}}
\makecvheader
\cvsection{${this.escape(company)}}

${this.escape(greeting)}

${paragraphs.map((paragraph) => this.escape(paragraph)).join('\n\n')}

${this.escape(closing)}

${this.escape(fullName)}
\end{document}
`;
  }

  private sourceExperiences(profile: JsonRecord): SourceExperience[] {
    return this.asRecordArray(profile.experience).map((item, index) => ({
      sourceId: `experience-${index + 1}`,
      company: this.asString(item.company),
      role: this.asString(item.role),
      startDate: this.asString(item.startDate),
      endDate: item.endDate === null ? null : this.asString(item.endDate) || null,
      location: this.asString(item.location)
    })).filter((item) => item.company || item.role);
  }

  private byReverseChronology<T extends { sourceId: string }>(items: T[], sourceIndex: Map<string, SourceExperience>): T[] {
    return items.slice().sort((left, right) => {
      const leftSource = sourceIndex.get(left.sourceId);
      const rightSource = sourceIndex.get(right.sourceId);
      return this.experienceRank(rightSource) - this.experienceRank(leftSource);
    });
  }

  private experienceRank(source?: SourceExperience): number {
    if (!source) return 0;
    if (source.endDate === null) return 9999;
    return this.dateRank(source.endDate || source.startDate);
  }

  private dateRank(value: string | null): number {
    if (!value) return 9999;
    const year = /\d{4}/.exec(value)?.[0];
    return year ? Number(year) : 0;
  }

  private personalInfo(identity: JsonRecord): string {
    const links = this.asRecord(identity.links);
    const items = [
      this.asString(identity.email) ? `\\email{${this.escape(this.asString(identity.email))}}` : '',
      this.asString(identity.phone) ? `\\phone{${this.escape(this.asString(identity.phone))}}` : '',
      this.asString(identity.location) ? `\\location{${this.escape(this.asString(identity.location))}}` : '',
      this.asString(links.linkedin) ? `\\linkedin{${this.escapeHandle(this.asString(links.linkedin))}}` : '',
      this.asString(links.github) ? `\\github{${this.escapeHandle(this.asString(links.github))}}` : ''
    ].filter(Boolean);
    return items.join('\n  ');
  }

  private languages(profile: JsonRecord): string {
    const importedLanguages = this.asRecord(this.importedProfile(profile).languages);
    const factual = Object.entries(importedLanguages)
      .map(([language, value]) => {
        const details = this.asRecord(value);
        const rawLevel = details.cv_level;
        const level = typeof rawLevel === 'number'
          ? Math.max(1, Math.min(5, Math.round(rawLevel)))
          : this.asString(details.level).toLowerCase() === 'native'
            ? 5
            : 0;
        return { language, level };
      })
      .filter((item) => item.language);
    if (factual.length) {
      return factual.slice(0, 6).map((item) => item.level > 0
        ? `\\cvskill{${this.escape(item.language)}}{${item.level}}`
        : `\\cvtag{${this.escape(item.language)}}`
      ).join('\n\\divider\n');
    }
    const skills = this.asRecord(profile.skills);
    const languages = this.asStringArray(skills.languages);
    if (!languages.length) return '\\small{Non renseigné}';
    return languages.slice(0, 6).map((language) => `\\cvtag{${this.escape(language)}}`).join('\n');
  }

  private education(profile: JsonRecord): string {
    const education = this.asRecordArray(profile.education);
    if (!education.length) return '\\small{Non renseigné}';
    return education.slice(0, 6).map((item) => {
      const degree = [this.asString(item.degree), this.asString(item.field)].filter(Boolean).join(' — ');
      return `\\cvevent{${this.escape(degree)}}{${this.escape(this.asString(item.school))}}{${this.escape(this.period(this.asString(item.startDate), item.endDate === null ? null : this.asString(item.endDate) || null))}}{${this.escape(this.asString(item.location))}}`;
    }).join('\n\\divider\n');
  }

  private training(profile: JsonRecord): string {
    const imported = this.importedProfile(profile);
    const training = [
      ...this.asStringArray(profile.professionalTraining),
      ...this.asStringArray(profile.training),
      ...this.asStringArray(imported.professional_training),
      ...this.asStringArray(imported.training),
      ...this.asStringArray(imported.certifications)
    ].filter((item, index, items) => items.indexOf(item) === index);
    return training.length ? this.itemize(training.slice(0, 6)) : '\\small{Non renseigné}';
  }

  private itemize(items: string[]): string {
    return ['\\begin{itemize}', ...items.map((item) => `  \\item ${this.escape(item)}`), '\\end{itemize}'].join('\n');
  }

  private employer(sourceId: string, company: string): string {
    return /cnes/i.test(sourceId) || /^cnes$/i.test(company.trim()) ? 'CNES' : company;
  }

  private period(startDate: string, endDate: string | null): string {
    if (!startDate && !endDate) return '';
    return `${startDate || ''} à ${endDate || 'aujourd’hui'}`;
  }

  private escapeHandle(value: string): string {
    const handle = value
      .replace(/^https?:\/\/(?:www\.)?[^/]+\//i, '')
      .replace(/^in\//i, '')
      .replace(/\/$/, '');
    return this.escape(handle);
  }

  private escapeUrl(value: string): string {
    return value.replace(/([%#])/g, '\\$1');
  }

  private escape(value: string): string {
    const replacements: Record<string, string> = {
      '\\': '\\textbackslash{}',
      '&': '\\&',
      '%': '\\%',
      '$': '\\$',
      '#': '\\#',
      '_': '\\_',
      '{': '\\{',
      '}': '\\}',
      '~': '\\textasciitilde{}',
      '^': '\\textasciicircum{}'
    };
    return value.replace(/[\\&%$#_{}~^]/g, (character) => replacements[character]);
  }

  private validateSectionOrder(tex: string): void {
    const order = [...tex.matchAll(/\\cvsection\{([^{}]+)\}/g)].map((match) => match[1]);
    const expected = ['Experience', 'Profile', 'Target Role Fit', 'Languages', 'Education', 'Professional Training', 'Projects', 'Compétences clés'];
    if (order.join('|') !== expected.join('|')) throw new ServiceUnavailableException('cv_agent_template_sections_invalid');
  }

  private asRecord(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private importedProfile(profile: JsonRecord): JsonRecord {
    const privateKnowledge = this.asRecord(profile.privateKnowledge);
    const privateProfile = this.asRecord(privateKnowledge.profile);
    return this.asRecord(privateProfile.importedProfile);
  }

  private asRecordArray(value: unknown): JsonRecord[] {
    return Array.isArray(value) ? value.map((item) => this.asRecord(item)).filter((item) => Object.keys(item).length > 0) : [];
  }

  private asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((item) => this.asString(item)).filter(Boolean) : [];
  }
}
