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
    templateRules: [
      'Ne jamais reconstruire un CV ou une lettre depuis zéro si un template source validé existe.',
      'Préserver la structure AltaCV, les blocs, les sections obligatoires, les commandes et les chemins partagés.',
      'Modifier uniquement les blocs nécessaires et ne jamais supprimer une section sans instruction explicite.',
      'Pour chaque nouvelle version, partir de la dernière bonne base, garder un nom explicite et documenter les changements.',
      'Contrôler avant rendu : nom du fichier, titre, en-tête, sections obligatoires, cohérence du profil, absence de trou visuel, absence de page vide et absence de doublons.'
    ],
    templateFamilies: {
      generalTechnical: [
        'ingénieur R&D',
        'traitement du signal',
        'data',
        'logiciel scientifique',
        'validation',
        'systèmes complexes'
      ],
      signalProcessing: [
        'signaux faibles',
        'bruit',
        'FFT',
        'PSD',
        'CSD',
        'corrélation',
        'filtrage',
        'détection',
        'estimation',
        'simulation',
        'validation',
        'performance',
        'Python',
        'C/C++ avec prudence'
      ],
      dataIa: [
        'Python',
        'pandas',
        'NumPy',
        'scikit-learn',
        'validation de modèles',
        'métriques',
        'pipelines',
        'LLM',
        'outils IA',
        'Agentic AI',
        'MCP',
        'chatbots',
        'logs',
        'OpenSearch',
        'Grafana',
        'Sentry si pertinent'
      ],
      radarFpga: [
        'chaînes de traitement',
        'architecture de code',
        'validation algorithmique',
        'débit',
        'latence',
        'parallélisation',
        'architecture pipeline',
        'performance computationnelle',
        'Python',
        'C/C++ niveau réel',
        'Linux/HPC',
        'ne jamais écrire expert FPGA, développeur VHDL/Verilog, expérience FPGA directe, expert radar ou radar maîtrisé sans validation explicite'
      ],
      technicalProjectManagement: [
        'coordination transverse',
        'suivi d’actions',
        'documentation',
        'réunions',
        'consolidation',
        'reporting technique',
        'support applicatif',
        'Build/RUN si défendable',
        'Jira',
        'Confluence',
        'Zenhub',
        'ne pas inventer budget, KPI, responsabilité TMA ou titre PMO officiel'
      ]
    },
    experienceRules: {
      vev: [
        'Valoriser TypeScript, Angular, Node.js, services web/backend, support applicatif, analyse de logs, Sentry, Grafana, OpenSearch, diagnostic, flux opérationnels, outils IA pour logs et documentation.',
        'Ne pas transformer VEV en expérience radar, FPGA, traitement du signal ou data science avancée.'
      ],
      cnes: [
        'Valoriser CATpyLISA, architecture de code, architecture de traitement, Python, ingestion, configuration, transformation, comparaison, validation, restitution, interfaces, modules, workflows reproductibles, critères d’acceptation, analyse d’écarts, standardisation, coordination internationale et Linux/HPC.',
        'Ne pas afficher OCA/Lagrange comme employeur quand le CV doit rester sur CNES.'
      ],
      antwerpen: [
        'Valoriser données capteurs, séries temporelles, multicanal, FFT, PSD, CSD, cohérence, corrélations, bruit, modèles de bruit, impact design, performance instrumentale, HTCondor/HPC et BELGRAV.',
        'BELGRAV : écrire que Guillaume a organisé/animé les réunions entre laboratoires et universités belges pour structurer la recherche belge en ondes gravitationnelles.'
      ],
      artemis: [
        'Valoriser traitement du signal, signaux faibles, séparation de composantes, estimation, bruit, MCMC, Fisher, vraisemblance, simulation, validation, étude de sensibilité et publications.',
        'Ne pas en faire une thèse abstraite sans lien industriel.'
      ]
    },
    skillHierarchy: [
      'Écrire normalement les expériences directes.',
      'Mettre les compétences fortes dans compétences clés.',
      'Formuler prudemment les compétences transférables.',
      'Préciser les connaissances intermédiaires comme C/C++ niveau intermédiaire.',
      'Ne pas mettre les domaines non pratiqués comme acquis.'
    ],
    letterRules: [
      'Trois paragraphes maximum.',
      'Pas de survente.',
      'Pas de lettre universitaire.',
      'Pas de répétition complète du CV.',
      'Toujours orienter sur les besoins du poste.'
    ],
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
    'chercheur pur sans dimension delivery logiciel/data',
    'expert FPGA',
    'développeur VHDL/Verilog',
    'expert radar',
    'expérience FPGA',
    'architecture FPGA complète',
    'expert IA',
    'expert deep learning',
    'architecte LLM',
    'MLOps senior',
    'IA en production à grande échelle',
    'chef de projet officiel',
    'PMO officiel',
    'budget inventé',
    'KPI inventés',
    'responsable TMA'
  ],
  mustPreserve: [
    'CNES uniquement comme employeur pour 2023-2025',
    'titre R&D Engineer and Data Project Manager pour le pilotage technique ou data',
    'géographie Alpes-Maritimes et Nice dans le ciblage',
    'ne jamais inventer disponibilité, situation, expérience ou maîtrise',
    'ne jamais supprimer expériences, formation, projets ou compétences sans demande explicite',
    'garder la structure AltaCV avec en-tête, profil, expériences, formation, langues, projets et compétences clés',
    'préserver begin paracol, switchcolumn, end paracol et sections hors paracol'
  ]
};
