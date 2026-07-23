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

const frenchCv = String.raw`
\documentclass{altacv}
\tagline{Ingénieur IVVQ Logiciel | Validation fonctionnelle, non-régression, CI/CD}
\begin{document}
\cvsection{Expérience}
\cvevent{Software Engineer -- Validation}{VEV Platform Services France}{2025 -- 2026}{Valbonne}
\begin{itemize}
\item Validation fonctionnelle entre exigences métier, données terrain et comportements observés.
\item Analyse d'anomalies, reproduction des incidents et documentation des résultats.
\item Tests d'intégration entre API, Kafka, JSON, FTP et services applicatifs.
\item Observabilité avec Sentry et OpenSearch pour erreurs, logs et événements.
\end{itemize}
\cvevent{Ingénieur R\&D senior -- IVVQ de pipelines scientifiques}{CNES}{2023 -- 2025}{Nice}
\begin{itemize}
\item Définition de critères d'acceptation, cas de test et jeux de données de référence.
\item Tests de non-régression intégrés dans GitLab CI/CD.
\item Vérification de la cohérence des sorties, analyse des écarts et validation des performances.
\item Documentation des exigences, décisions, résultats, anomalies et corrections.
\end{itemize}
\cvevent{Data Scientist -- Vérification et traitement du signal}{Universiteit Antwerpen}{2021 -- 2023}{Antwerp}
\begin{itemize}
\item Définition de scénarios, paramètres, jeux d'entrée, métriques et critères de comparaison.
\item Exécution de workflows Python/MCMC sur plusieurs configurations et niveaux de bruit.
\item Investigation des différences entre modèles, données et résultats attendus.
\item Reporting et coordination internationale.
\end{itemize}
\cvevent{Ingénieur R\&D junior -- Simulation, tests et validation de modèles}{ARTEMIS}{2018 -- 2021}{Nice}
\begin{itemize}
\item Développement de workflows Python et C pour la simulation et le traitement de données.
\item Définition de scénarios de test, jeux de données et résultats de référence.
\item Comparaison de configurations, analyse d'écarts et études de sensibilité.
\item Vérification de la cohérence des résultats et documentation des limites.
\end{itemize}
\cvsection{Profil}
\cvtag{Validation fonctionnelle}\cvtag{Qualification logicielle}\cvtag{Procédures de tests}\cvtag{Cas de test}\cvtag{Critères d'acceptation}
\cvtag{Tests de non-régression}\cvtag{Tests d'intégration}\cvtag{Analyse de résultats}\cvtag{Traçabilité}\cvtag{Cycle en V}
\cvtag{Sentry}\cvtag{OpenSearch}\cvtag{Support utilisateur}\cvtag{Documentation}\cvtag{Confluence}
\cvtag{Python}\cvtag{Java}\cvtag{C}\cvtag{SQL}\cvtag{Linux}\cvtag{Bash}\cvtag{Git}\cvtag{GitLab CI/CD}\cvtag{Docker}\cvtag{Jupyter}
\cvsection{Adéquation au poste}
Validation fonctionnelle, procédures de tests, non-régression, anomalies et support utilisateur.
\cvsection{Projets principaux}
CATpyLISA, VEV et Einstein Telescope.
\cvsection{Compétences clés}
IVVQ, validation, anomalies, support, développement et automatisation.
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

  it('accepts current French AltaCV section names from the CV repository', () => {
    expect(isUsableHistoricalCv(frenchCv)).toBe(true);

    const reference = historicalReference('applications/capgemini/ingenieur-ivvq-logiciel/CV.tex', frenchCv, corpusTokens('Capgemini IVVQ logiciel validation'));

    expect(reference).toEqual(expect.objectContaining({
      path: 'applications/capgemini/ingenieur-ivvq-logiciel/CV.tex',
      tagline: 'Ingénieur IVVQ Logiciel | Validation fonctionnelle, non-régression, CI/CD',
      score: expect.any(Number),
      fragments: expect.any(Array)
    }));
    expect(reference?.score).toBeGreaterThan(0);
    expect(reference?.fragments.length).toBeGreaterThan(0);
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
