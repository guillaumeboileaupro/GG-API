export const GUILLAUME_PRIVATE_CRITERIA: Record<string, unknown> = {
  primaryProfile: {
    label: 'Data scientist',
    experienceYears: 8,
    keepAsMainIdentity: true
  },
  acceptedRoles: [
    'Data scientist',
    'Ingénieur logiciel',
    "Ingénieur d'études et développement",
    'Data analyst',
    'Chef de projet informatique',
    'Chef de projet technique',
    'Ingénieur validation',
    'Ingénieur test validation',
    'Ingénieur système',
    'Ingénieur R&D',
    'PMO',
    'Coordinateur technique',
    'Ingénieur traitement du signal'
  ],
  highPriorityDomains: [
    'spatial',
    'software',
    'IA',
    'data',
    'validation',
    'Python',
    'R&D',
    'segment sol',
    'CNES/ESA',
    'systèmes',
    'pilotage technique',
    'traitement du signal'
  ],
  geography: {
    primaryArea: 'Alpes-Maritimes 06',
    preferredLocations: ['Nice', 'Sophia Antipolis', 'Antibes', 'Cannes', 'Monaco', 'Valbonne'],
    secondaryLocations: ['Paris hybride', 'Paris si opportunité forte']
  },
  scoringWeights: {
    roleAlignment: 25,
    domainAlignment: 25,
    skillAlignment: 25,
    geographyAlignment: 15,
    writingStrategyAlignment: 10
  },
  deprioritize: [
    'poste chef de projet distribution bancaire sans contenu technique fort',
    'poste commercial pur',
    'poste management sans data, logiciel, spatial, système ou R&D',
    'poste IVVQ pur qui ne valorise pas logiciel, data ou système'
  ],
  strongCvStrategy: [
    'court',
    'impactant',
    'punchy',
    'orienté réalisations',
    "neutraliser le vocabulaire trop académique pour l'industrie",
    'présenter le profil comme projet, data et software delivery'
  ],
  roleSpecificNotes: {
    thalesResponsibleOffers: [
      'Valoriser VEV comme expérience industrielle avec équipements électriques et électroniques.',
      'Ne pas exagérer en conception électronique.'
    ],
    acriSt: [
      'Montrer le profil scientifique, data et software web.',
      'Valoriser Python, Angular, Node.js, REST API, backend, FTP et CPMS si pertinent.'
    ],
    meritisPythonSenior: [
      'Valoriser Python backend, API, data workflows, qualité, traçabilité, documentation et industrialisation IA.'
    ]
  },
  forbiddenPhrasings: [
    'Je ne suis pas encore formé à Spark, Scala ou',
    'profil uniquement académique',
    'chercheur pur sans dimension delivery logiciel/data'
  ],
  mustPreserve: [
    'CNES uniquement comme employeur pour 2023-2025',
    'titre R&D Engineer and Data Project Manager pour le pilotage technique ou data',
    'géographie Alpes-Maritimes et Nice dans le ciblage',
    'ne jamais inventer disponibilité, situation, expérience ou maîtrise'
  ]
};
