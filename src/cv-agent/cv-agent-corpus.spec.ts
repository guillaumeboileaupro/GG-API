import { corpusTokens, historicalCvFragments, historicalReference, isUsableHistoricalCv } from './cv-agent-corpus';

const cv = String.raw`
\documentclass{altacv}
\tagline{Senior backend engineer for space systems}
\begin{document}
\cvsection{Experience}
\cvevent{Space Platform}{CNES}{2023 -- 2025}{Toulouse}
\begin{itemize}
\item Built deterministic backend services for mission planning and operations.
\item Delivered NestJS APIs with MongoDB persistence and audited decisions.
\item Integrated observability, security controls and deployment automation.
\item Coordinated product feedback loops with engineering stakeholders.
\end{itemize}
\cvevent{Cloud Platform}{Research Lab}{2021 -- 2023}{Paris}
\begin{itemize}
\item Developed TypeScript services for document generation workflows.
\item Implemented ranking pipelines over historical technical documents.
\item Maintained CI validation and reproducible compilation jobs.
\item Reviewed architecture choices for security and maintainability.
\end{itemize}
\cvevent{Data Systems}{University}{2019 -- 2021}{Paris}
\begin{itemize}
\item Modelled MongoDB schemas for traceable private knowledge.
\item Wrote explainable matching logic for scientific projects.
\item Produced LaTeX deliverables from structured source data.
\item Reduced manual editing through deterministic renderers.
\end{itemize}
\cvevent{Numerical Software}{Institute}{2017 -- 2019}{Lyon}
\begin{itemize}
\item Built Python prototypes for signal analysis and validation.
\item Migrated selected mechanisms into production TypeScript services.
\item Documented scientific assumptions and data provenance.
\item Supported users during iterative review cycles.
\end{itemize}
\cvsection{Profile}
\cvtag{NestJS}\cvtag{MongoDB}\cvtag{TypeScript}\cvtag{LaTeX}\cvtag{CNES}
\cvtag{Space}\cvtag{Backend}\cvtag{Security}\cvtag{Ranking}\cvtag{Corpus}
\cvtag{Renderer}\cvtag{PDF}\cvtag{CI}\cvtag{Testing}\cvtag{Architecture}
\cvtag{Deterministic}\cvtag{Audit}\cvtag{Knowledge}\cvtag{Migration}\cvtag{Research}
\cvtag{Cloud}\cvtag{API}\cvtag{Traceability}\cvtag{Automation}\cvtag{Operations}
\cvsection{Target Role Fit}
Backend engineering, space systems, MongoDB, deterministic document generation.
\cvsection{Projects}
Historical CV corpus ranking and LaTeX rendering.
\cvsection{Compétences clés}
NestJS, MongoDB, TypeScript, LaTeX, deterministic matching.
\end{document}
`;

describe('cv-agent-corpus', () => {
  it('extracts tokens and reusable fragments from historical CV LaTeX', () => {
    expect(Array.from(corpusTokens('Ingénieur NestJS MongoDB pour mission CNES'))).toEqual(expect.arrayContaining(['nestjs', 'mongodb', 'cnes']));
    expect(isUsableHistoricalCv(cv)).toBe(true);

    const fragments = historicalCvFragments(cv);
    expect(fragments.length).toBeGreaterThanOrEqual(4);
    expect(fragments[0]).toEqual(expect.objectContaining({
      text: expect.stringContaining('Space Platform'),
      tokens: expect.arrayContaining(['space', 'nestjs', 'mongodb'])
    }));
  });

  it('ranks a usable historical CV against offer tokens', () => {
    const reference = historicalReference('applications/cnes/CV_cnes.tex', cv, corpusTokens('CNES backend NestJS MongoDB'));

    expect(reference).toEqual(expect.objectContaining({
      path: 'applications/cnes/CV_cnes.tex',
      tagline: 'Senior backend engineer for space systems',
      score: expect.any(Number),
      fragments: expect.any(Array)
    }));
    expect(reference?.score).toBeGreaterThan(0);
    expect(reference?.fragments.length).toBeGreaterThan(0);
  });
});
