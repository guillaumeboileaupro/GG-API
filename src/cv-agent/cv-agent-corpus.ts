export type CvAgentHistoricalReference = {
  path: string;
  tagline: string;
  score: number;
  textSize: number;
  content: string;
  fragments: CvAgentHistoricalFragment[];
};

export type CvAgentHistoricalFragment = {
  text: string;
  tokens: string[];
};

const STOPWORDS = new Set([
  'avec', 'dans', 'pour', 'une', 'des', 'les', 'sur', 'and', 'the', 'with',
  'from', 'this', 'that', 'role', 'poste', 'profil', 'experience', 'ingenieur',
  'engineer', 'senior', 'junior', 'france', 'mission'
]);

const REQUIRED_SECTION_GROUPS = [
  ['Experience', 'Expérience'],
  ['Profile', 'Profil'],
  ['Target Role Fit', 'Adéquation au poste'],
  ['Projects', 'Projets', 'Projets principaux'],
  ['Compétences clés']
];

export function corpusTokens(value: string): Set<string> {
  const normalized = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return new Set(
    (normalized.match(/[a-z0-9+#.-]{3,}/g) || []).filter((token) => !STOPWORDS.has(token))
  );
}

export function plainLatexText(tex: string): string {
  return tex
    .replace(/%.*$/gm, '')
    .replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1')
    .replace(/\\[A-Za-z@]+(?:\[[^\]]*\])?/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function historicalCvTagline(tex: string): string {
  return /\\tagline\{([^\n{}]+)\}/.exec(tex)?.[1]?.trim() || '';
}

function hasCvSection(tex: string, section: string): boolean {
  return tex.includes(`\\cvsection{${section}}`);
}

export function isUsableHistoricalCv(tex: string): boolean {
  if (!REQUIRED_SECTION_GROUPS.every((sections) => sections.some((section) => hasCvSection(tex, section)))) {
    return false;
  }
  return (tex.match(/\\cvevent\{/g)?.length || 0) >= 4
    && (tex.match(/\\item\s+/g)?.length || 0) >= 12
    && (tex.match(/\\cvtag\{/g)?.length || 0) >= 25;
}

export function historicalCvFragments(tex: string): CvAgentHistoricalFragment[] {
  const fragments = new Map<string, CvAgentHistoricalFragment>();
  for (const match of tex.matchAll(/\\cvevent\{([\s\S]*?)(?=\\cvevent\{|\\cvsection\{|\\end\{document\}|$)/g)) {
    const text = plainLatexText(match[0]).slice(0, 1_200);
    const tokens = Array.from(corpusTokens(text)).slice(0, 80);
    if (text.length >= 80 && tokens.length >= 3) fragments.set(text, { text, tokens });
  }
  for (const match of tex.matchAll(/\\cvsection\{([^{}]+)\}([\s\S]*?)(?=\\cvsection\{|\\end\{document\}|$)/g)) {
    const text = plainLatexText(`${match[1]} ${match[2]}`).slice(0, 1_200);
    const tokens = Array.from(corpusTokens(text)).slice(0, 80);
    if (text.length >= 80 && tokens.length >= 3) fragments.set(text, { text, tokens });
  }
  return Array.from(fragments.values()).slice(0, 24);
}

export function historicalReference(
  path: string,
  tex: string,
  queryTokens: Set<string>
): CvAgentHistoricalReference | null {
  if (!isUsableHistoricalCv(tex)) return null;
  const tagline = historicalCvTagline(tex);
  const plain = plainLatexText(tex);
  const documentTokens = corpusTokens(`${path}\n${tagline}\n${plain}`);
  let score = 0;
  for (const token of queryTokens) {
    if (documentTokens.has(token)) score += 1;
    if (path.toLowerCase().includes(token) || tagline.toLowerCase().includes(token)) score += 4;
  }
  return { path, tagline, score, textSize: plain.length, content: tex.slice(0, 14_000), fragments: historicalCvFragments(tex).slice(0, 6) };
}
