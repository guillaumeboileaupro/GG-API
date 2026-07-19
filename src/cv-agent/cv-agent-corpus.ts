export type CvAgentHistoricalReference = {
  path: string;
  tagline: string;
  score: number;
  textSize: number;
  content: string;
};

const STOPWORDS = new Set([
  'avec', 'dans', 'pour', 'une', 'des', 'les', 'sur', 'and', 'the', 'with',
  'from', 'this', 'that', 'role', 'poste', 'profil', 'experience', 'ingenieur',
  'engineer', 'senior', 'junior', 'france', 'mission'
]);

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

export function isUsableHistoricalCv(tex: string): boolean {
  const sections = [
    '\\cvsection{Experience}',
    '\\cvsection{Profile}',
    '\\cvsection{Target Role Fit}',
    '\\cvsection{Projects}',
    '\\cvsection{Compétences clés}'
  ];
  if (!sections.every((section) => tex.includes(section))) return false;
  return (tex.match(/\\cvevent\{/g)?.length || 0) >= 4
    && (tex.match(/\\item\s+/g)?.length || 0) >= 12
    && (tex.match(/\\cvtag\{/g)?.length || 0) >= 25;
}

export function historicalReference(
  path: string,
  tex: string,
  queryTokens: Set<string>
): CvAgentHistoricalReference | null {
  if (!isUsableHistoricalCv(tex)) return null;
  const tagline = /\\tagline\{([^\n{}]+)\}/.exec(tex)?.[1]?.trim() || '';
  const plain = plainLatexText(tex);
  const documentTokens = corpusTokens(`${path}\n${tagline}\n${plain}`);
  let score = 0;
  for (const token of queryTokens) {
    if (documentTokens.has(token)) score += 1;
    if (path.toLowerCase().includes(token) || tagline.toLowerCase().includes(token)) score += 4;
  }
  return { path, tagline, score, textSize: plain.length, content: tex.slice(0, 14_000) };
}
