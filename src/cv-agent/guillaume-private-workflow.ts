export const GUILLAUME_PRIVATE_WORKFLOW: Record<string, unknown> = {
  stages: [
    'Lire toute la connaissance avant toute sélection éditoriale.',
    "Lire et structurer l'offre.",
    'Afficher le matching déterministe.',
    'Demander uniquement les informations réellement manquantes.',
    "Analyser le match avec le modèle.",
    'Distinguer compétence directe, compétence transférable, écart réel et bloqueur réel.',
    'Définir le positionnement recommandé.',
    'Classer les CV historiques par proximité.',
    'Sélectionner entre trois et six références historiques complètes et denses.',
    'Comparer et synthétiser plusieurs CV sans utiliser de CV maître.',
    'Contrôler la densité du brouillon contre la médiane des références.',
    'Effectuer un contrôle factuel complet.',
    'Rendre le contenu dans le template AltaCV verrouillé.',
    'Compiler et afficher les aperçus TeX et PDF.',
    'Permettre les modifications interactives avec historique.',
    'Demander une validation humaine finale.'
  ],
  analysisSections: [
    'score brut',
    'compétences connues',
    'cibles personnelles',
    'géographie',
    'match estimé',
    'niveau et verdict',
    'points forts réels',
    'compétences transférables',
    'écarts réels',
    'bloqueurs',
    'positionnement recommandé'
  ],
  editorialConstraints: {
    referenceCountMin: 3,
    referenceCountMax: 6,
    experienceCountMin: 2,
    experienceCountMax: 5,
    bulletsPerExperienceMin: 4,
    bulletsPerExperienceMax: 6,
    projectCountMin: 2,
    projectCountMax: 4,
    skillGroupCountMin: 5,
    skillGroupCountMax: 8,
    rejectLowDensityDraft: true,
    rejectDuplicateBullets: true,
    noSingleMasterCv: true,
    modelMustNotProduceLatex: true,
    employerAndPeriodsComeFromFacts: true,
    reverseChronologicalOrder: true
  },
  lockedSectionOrder: [
    'Experience',
    'Profile',
    'Target Role Fit',
    'Languages',
    'Education',
    'Professional Training',
    'Projects',
    'Compétences clés'
  ],
  uiRequirements: [
    'moniteur activité agent prêt, appel en cours, terminé ou erreur',
    'diagnostic des providers sans afficher les secrets',
    'sélecteur de variante de matching',
    'compteurs faits appris et messages mémorisés',
    'matching déterministe détaillé avec preuves',
    'analyse du modèle séparée du matching déterministe',
    'questions utiles mémorisées puis recalcul',
    'liste des références historiques utilisées',
    'aperçu PDF intégré',
    'téléchargements TeX et PDF séparés',
    'avertissements et corrections automatiques de compilation',
    'historique des révisions interactives',
    'validation finale explicite'
  ]
};

export const GUILLAUME_HISTORICAL_REFERENCE_RULES: Array<Record<string, unknown>> = [
  {
    sourcePattern: 'applications/**/CV*.tex',
    purpose: 'corpus global et références éditoriales',
    selection: 'proximité avec offre, complétude et densité',
    minimum: 3,
    maximum: 6
  },
  {
    rule: 'Aucun CV maître',
    explanation: 'Chaque CV historique reste une référence parmi les autres.'
  },
  {
    rule: 'Synthèse multi-CV',
    explanation: 'Comparer les meilleurs angles, détails techniques, projets et formulations de plusieurs références.'
  },
  {
    rule: 'Contrôle de densité',
    explanation: 'Comparer le brouillon à la médiane des références et refuser un contenu pauvre.'
  }
];
