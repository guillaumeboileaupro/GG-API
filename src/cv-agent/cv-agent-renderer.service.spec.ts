import { ServiceUnavailableException } from '@nestjs/common';
import { CvAgentDraft } from './cv-agent-generator.service';
import { CvAgentRendererService } from './cv-agent-renderer.service';

const profile = {
  identity: {
    fullName: 'Guillaume & Boileau',
    location: 'Nice_06',
    email: 'guillaume@example.com',
    phone: '+33 6 00 00 00 00',
    links: {
      linkedin: 'https://www.linkedin.com/in/guillaume-boileau/',
      github: 'https://github.com/guillaumeboileaupro'
    }
  },
  experience: [
    { company: 'CNES', role: 'Ingénieur R&D', startDate: '2023', endDate: '2025', location: 'Nice' },
    { company: 'Universiteit Antwerpen', role: 'Researcher', startDate: '2021', endDate: null, location: 'Antwerp' }
  ],
  education: [
    { school: 'Université Côte d’Azur', degree: 'Doctorat', field: 'Physique', startDate: '2018', endDate: '2021', location: 'Nice' }
  ],
  skills: { languages: ['English', 'Spanish'] },
  interests: ['Machine learning', 'Logiciel scientifique'],
  professionalTraining: ['Formation spatiale LISA'],
  privateKnowledge: {
    profile: {
      importedProfile: {
        languages: {
          French: { level: 'native', status: 'confirmed' },
          English: { cv_level: 4, status: 'confirmed' },
          Spanish: { cv_level: 2, status: 'confirmed' }
        }
      }
    }
  }
};

const draft: CvAgentDraft = {
  cv: {
    tagline: 'Signal & Software Engineer',
    profileSummary: 'Résumé ciblé',
    profilePositioning: 'Positionnement scientifique',
    profileBullets: ['A', 'B', 'C', 'D'],
    targetRoleFit: ['E', 'F', 'G', 'H'],
    experiences: [
      { sourceId: 'experience-1', context: 'Mission LISA', objective: 'Fiabiliser', bullets: ['A', 'B', 'C', 'D'] },
      { sourceId: 'experience-2', context: 'Einstein Telescope', objective: 'Réduire le bruit', bullets: ['E', 'F', 'G', 'H'] }
    ],
    projects: [
      { sourceId: 'experience-1', title: 'CATpyLISA', description: 'Pipeline', role: 'Développement', skills: 'Python & tests' },
      { sourceId: 'experience-2', title: 'Noise model', description: 'Analyse', role: 'Recherche', skills: 'Signal' }
    ],
    skillGroups: [1, 2, 3, 4, 5].map((index) => ({ title: `Groupe ${index}`, skills: ['A', 'B', 'C', 'D', 'E'] }))
  },
  coverLetterBody: 'Premier paragraphe.\n\nDeuxième paragraphe.'
};

describe('CvAgentRendererService', () => {
  const service = new CvAgentRendererService();

  it('renders the canonical self-contained AltaCV structure', () => {
    const tex = service.renderCv(profile, draft);
    expect(tex).toContain('\\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}');
    expect(tex).toContain('\\definecolor{PastelRed}{HTML}{00B0DA}');
    expect(tex).toContain('\\columnratio{0.64}');
    expect(tex).toContain('\\name{Guillaume \\& Boileau}');
    expect(tex).toContain('\\tagline{Signal \\& Software Engineer}');
    expect(tex).toContain('\\email{guillaume@example.com}');
    expect(tex).toContain('\\linkedin{guillaume-boileau}');
    expect(tex).toContain('\\github{guillaumeboileaupro}');
    expect(tex).toContain('\\cvevent{\\textbf{Ingénieur R\\&D}}{CNES}{2023 à 2025}{Nice}');
    expect(tex).toContain('2021 à aujourd’hui');
    expect(tex).toContain('\\cvskill{French}{5}');
    expect(tex).toContain('\\cvskill{English}{4}');
    expect(tex).toContain('\\cvskill{Spanish}{2}');
    expect(tex).toContain('Formation spatiale LISA');
    expect(tex).toContain('\\cvevent{Doctorat — Physique}{Université Côte d’Azur}{2018 à 2021}{Nice}');
    expect(tex).toContain('\\cvtag{E}');
    expect(tex).not.toContain('\\input{');
    expect(tex).not.toContain('\\photoL');
    expect(tex).not.toMatch(/%%[A-Z_]+%%/);
  });

  it('uses an imported AltaCV source template as the main document', () => {
    const sourceTemplate = String.raw`\documentclass[8pt,a4paper,ragged2e,withhyper]{../_shared/altacv}
% historical source marker
\input{../_shared/pubs-num.tex}
\addbibresource{../_shared/sample.bib}
\begin{document}
\name{Old Name}
\tagline{Old Tagline}
\photoL{2.8cm}{../_shared/moi}
\personalinfo{%
  \email{old@example.test}
}
\makecvheader
\columnratio{0.64}
\begin{paracol}{2}
\cvsection{Experience}
OLD EXPERIENCE
\cvsection{Strengths}
OLD SKILLS
\switchcolumn
\cvsection{Summary and Strengths}
OLD PROFILE
\cvsection{Languages}
OLD LANGUAGES
\cvsection{Education And Formation }
OLD EDUCATION
\end{paracol}
\end{document}`;

    const tex = service.renderCv(profile, draft, sourceTemplate);

    expect(tex).toContain('% historical source marker');
    expect(tex).toContain('\\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}');
    expect(tex).toContain('\\photoL{2.8cm}{moi}');
    expect(tex).toContain('\\name{Guillaume \\& Boileau}');
    expect(tex).toContain('\\cvsection{Target Role Fit}');
    expect(tex).toContain('\\cvsection{Compétences clés}');
    expect(tex).not.toContain('OLD EXPERIENCE');
    expect(tex).not.toContain('\\input{');
    expect(tex).not.toContain('\\addbibresource{');
  });

  it('preserves a complete source template skeleton without canonicalizing sections', () => {
    const sourceTemplate = String.raw`\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}
\begin{document}
\name{Old Name}
\tagline{Old Tagline}
\personalinfo{old}
\makecvheader
\begin{paracol}{2}
% source skeleton before experience
\cvsection{Experience}
OLD EXPERIENCE
\switchcolumn
% source skeleton before profile
\cvsection{Profile}
OLD PROFILE
\cvsection{Target Role Fit}
OLD FIT
\cvsection{Languages}
OLD LANGUAGES
\cvsection{Education}
OLD EDUCATION
\cvsection{Professional Training}
OLD TRAINING
\end{paracol}
% source skeleton outside paracol
\cvsection{Projects}
OLD PROJECTS
\cvsection{Compétences clés}
OLD SKILLS
\end{document}`;

    const tex = service.renderCv(profile, draft, sourceTemplate);

    expect(tex).toContain('% source skeleton before experience');
    expect(tex).toContain('% source skeleton before profile');
    expect(tex).toContain('% source skeleton outside paracol');
    expect(tex).not.toContain('\\vspace{-0.3cm}');
    expect(tex).not.toContain('OLD EXPERIENCE');
    expect(tex).not.toContain('OLD SKILLS');
  });

  it('rejects a source template that leaves unresolved placeholders', () => {
    const sourceTemplate = String.raw`\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}
\begin{document}
\name{Old Name}
\tagline{Old Tagline}
\personalinfo{old}
\makecvheader
%%LEFTOVER%%
\begin{paracol}{2}
\cvsection{Experience}
OLD EXPERIENCE
\switchcolumn
\cvsection{Profile}
OLD PROFILE
\cvsection{Target Role Fit}
OLD FIT
\cvsection{Languages}
OLD LANGUAGES
\cvsection{Education}
OLD EDUCATION
\cvsection{Professional Training}
OLD TRAINING
\end{paracol}
\cvsection{Projects}
OLD PROJECTS
\cvsection{Compétences clés}
OLD SKILLS
\end{document}`;

    expect(() => service.renderCv(profile, draft, sourceTemplate)).toThrow(ServiceUnavailableException);
  });

  it('drops unsafe photos from imported source templates', () => {
    const sourceTemplate = String.raw`\documentclass[8pt,a4paper,ragged2e,withhyper]{altacv}
\begin{document}
\name{Old Name}
\tagline{Old Tagline}
\photoL{2.8cm}{https://example.test/moi.jpeg}
\personalinfo{old}
\makecvheader
\begin{paracol}{2}
\cvsection{Experience}
OLD EXPERIENCE
\cvsection{Strengths}
OLD SKILLS
\switchcolumn
\cvsection{Summary and Strengths}
OLD PROFILE
\cvsection{Languages}
OLD LANGUAGES
\cvsection{Education And Formation }
OLD EDUCATION
\end{paracol}
\end{document}`;

    const tex = service.renderCv(profile, draft, sourceTemplate);

    expect(tex).not.toContain('\\photoL');
    expect(tex).not.toContain('https://example.test');
  });

  it('adds a safe profile photo only when the asset path is local', () => {
    const tex = service.renderCv({ ...profile, identity: { ...profile.identity, photoUrl: 'moi.jpeg' } }, draft);
    const remote = service.renderCv({ ...profile, identity: { ...profile.identity, photoUrl: 'https://example.test/moi.jpeg' } }, draft);

    expect(tex).toContain('\\photoL{2.8cm}{moi}');
    expect(remote).not.toContain('\\photoL');
  });

  it('renders a deterministic letter without accepting model LaTeX', () => {
    const tex = service.renderLetter(profile, 'Example & Co', 'Engineer_1', draft.coverLetterBody, 'fr');
    expect(tex).toContain('\\documentclass[10pt,a4paper,ragged2e,withhyper]{altacv}');
    expect(tex).toContain('Example \\& Co');
    expect(tex).toContain('Candidature — Engineer\\_1');
    expect(tex).toContain('\\makecvheader');
    expect(tex).toContain('Madame, Monsieur,');
    expect(tex).toContain('Premier paragraphe.');
    expect(tex).toContain('Cordialement,');
  });

  it('orders experiences and projects by reverse chronology from source dates', () => {
    const tex = service.renderCv(profile, {
      ...draft,
      cv: {
        ...draft.cv,
        experiences: [draft.cv.experiences[0], draft.cv.experiences[1]],
        projects: [draft.cv.projects[0], draft.cv.projects[1]]
      }
    });

    expect(tex.indexOf('Einstein Telescope')).toBeLessThan(tex.indexOf('Mission LISA'));
    expect(tex.indexOf('Noise model')).toBeLessThan(tex.indexOf('CATpyLISA'));
  });

  it('does not rank an undated experience as ongoing', () => {
    const custom = {
      ...profile,
      experience: [
        { company: 'Undated', role: 'Ancien rôle', startDate: '', endDate: '', location: '' },
        { company: 'Current', role: 'Rôle actuel', startDate: '2024', endDate: null, location: 'Toulouse' },
        { company: 'Past', role: 'Rôle passé', startDate: '2020', endDate: '2022', location: 'Nice' }
      ]
    };
    const customDraft = {
      ...draft,
      cv: {
        ...draft.cv,
        experiences: [
          { ...draft.cv.experiences[0], sourceId: 'experience-1', context: 'Sans date', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] },
          { ...draft.cv.experiences[0], sourceId: 'experience-2', context: 'En cours', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] },
          { ...draft.cv.experiences[0], sourceId: 'experience-3', context: 'Passé', objective: 'Objectif', bullets: ['A', 'B', 'C', 'D'] }
        ],
        projects: [
          { ...draft.cv.projects[0], sourceId: 'experience-1' },
          { ...draft.cv.projects[1], sourceId: 'experience-2' }
        ]
      }
    };
    const tex = service.renderCv(custom, customDraft);

    expect(tex.indexOf('Rôle actuel')).toBeLessThan(tex.indexOf('Rôle passé'));
    expect(tex.indexOf('Rôle passé')).toBeLessThan(tex.indexOf('Ancien rôle'));
  });

  it('renders an English letter and handles missing contact fields', () => {
    const tex = service.renderLetter({ identity: { fullName: '', links: {} } }, 'Company', 'Role', 'Body', 'en');
    expect(tex).toContain('Guillaume Boileau');
    expect(tex).toContain('Application — Role');
    expect(tex).toContain('Dear Hiring Team,');
    expect(tex).toContain('Sincerely,');
    expect(tex).not.toContain('mailto:');
  });

  it('uses safe placeholders when profile sections are empty', () => {
    const minimal = { identity: { fullName: 'Guillaume', links: {} }, experience: profile.experience, skills: {}, education: [] };
    const tex = service.renderCv(minimal, draft);
    expect(tex).toContain('\\small{Non renseigné}');
    expect(tex).not.toContain('Formation professionnelle continue');
  });

  it('does not invent language levels from list position or use interests as training', () => {
    const tex = service.renderCv({ ...profile, privateKnowledge: {}, professionalTraining: [], training: [] }, draft);

    expect(tex).toContain('\\cvtag{English}');
    expect(tex).toContain('\\cvtag{Spanish}');
    expect(tex).not.toContain('\\cvskill{English}{5}');
    expect(tex).not.toContain('Machine learning');
  });

  it('rejects unknown experience and project source identifiers', () => {
    expect(() => service.renderCv(profile, {
      ...draft,
      cv: { ...draft.cv, experiences: [{ ...draft.cv.experiences[0], sourceId: 'unknown' }] }
    })).toThrow(ServiceUnavailableException);

    expect(() => service.renderCv(profile, {
      ...draft,
      cv: { ...draft.cv, projects: [{ ...draft.cv.projects[0], sourceId: 'unknown' }, draft.cv.projects[1]] }
    })).toThrow(ServiceUnavailableException);
  });

  it('normalizes missing dates and filters malformed profile entries', () => {
    const custom = {
      ...profile,
      experience: [null, {}, { company: 'Company', role: 'Role', startDate: '', endDate: '', location: '' }],
      education: [null, { school: 'School', degree: 'Degree', field: '', startDate: '', endDate: null, location: '' }],
      skills: { languages: ['English', 3, ''] },
      interests: []
    };
    const customDraft = {
      ...draft,
      cv: {
        ...draft.cv,
        experiences: [{ ...draft.cv.experiences[0], sourceId: 'experience-1' }],
        projects: [
          { ...draft.cv.projects[0], sourceId: 'experience-1' },
          { ...draft.cv.projects[1], sourceId: 'experience-1' }
        ]
      }
    };
    const tex = service.renderCv(custom, customDraft);
    expect(tex).toContain('\\cvevent{\\textbf{Role}}{Company}{}{}');
    expect(tex).toContain('\\cvevent{Degree}{School}{}{}');
    expect(tex).toContain('\\cvskill{English}{4}');
  });

  it('covers renderer fallback helpers used for imported templates', () => {
    const internal = service as unknown as {
      replaceCommandBlock: (tex: string, command: string, content: string) => string;
      applyPhoto: (tex: string, photo: string) => string;
      canonicalizeSections: (tex: string, replacements: Record<string, string>) => string;
      matchingBrace: (value: string, openIndex: number) => number;
      safeAssetPath: (value: string) => string;
      dateRank: (value: string | null) => number;
      escapeUrl: (value: string) => string;
    };

    expect(internal.replaceCommandBlock('\\begin{document}\nbody', 'name', 'Guillaume')).toContain('\\name{Guillaume}');
    expect(internal.replaceCommandBlock('\\name{broken', 'name', 'Guillaume')).toBe('\\name{broken');
    expect(internal.applyPhoto('\\photoL{2.8cm}{old}\\makecvheader', '\\photoL{2.8cm}{new}')).toContain(
      '\\photoL{2.8cm}{new}'
    );
    expect(internal.applyPhoto('\\makecvheader', '')).toBe('\\makecvheader');
    expect(internal.canonicalizeSections('not a document', {
      NAME: 'Guillaume',
      TAGLINE: 'Engineer',
      PERSONAL_INFO: '',
      PHOTO: '',
      PROFILE: 'Profile',
      TARGET_FIT: 'Fit',
      EXPERIENCE: 'Experience',
      LANGUAGES: 'Languages',
      EDUCATION: 'Education',
      TRAINING: 'Training',
      PROJECTS: 'Projects',
      SKILLS: 'Skills'
    })).toContain('\\cvsection{Experience}');
    expect(internal.matchingBrace('\\name{broken', 5)).toBe(-1);
    expect(internal.safeAssetPath('folder\\\\nested\\\\moi.webp')).toBe('moi');
    expect(internal.safeAssetPath('bad?.png')).toBe('');
    expect(internal.safeAssetPath('\\\\')).toBe('');
    expect(internal.dateRank('soon')).toBe(0);
    expect(internal.escapeUrl('a#b%c')).toBe('a\\#b\\%c');
  });
});
