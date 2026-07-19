import { CvProfile } from '../cv/dto/cv-helper-profile.dto';

export const PRIVATE_PROFILE_VERSION = 'cv-repository-2026-07-19-complete-v1';

export const GUILLAUME_PRIVATE_PROFILE: CvProfile = {
  identity: {
    fullName: 'Guillaume Boileau',
    title: 'R&D Engineer and Data Project Manager',
    location: 'Alpes-Maritimes, France',
    summary: 'Docteur en physique, data scientist et ingénieur logiciel Python orienté pipelines scientifiques, spatial, data, R&D, traitement du signal et validation.',
    links: {}
  },
  experience: [
    {
      company: 'VEV Platform Services France',
      role: 'Ingénieur logiciel et services plateforme',
      startDate: '2025',
      endDate: '2026',
      location: 'France',
      bullets: [
        'Intégration et fiabilisation de services terrain liés aux infrastructures de recharge électrique.',
        "Traitement de flux FTP, supervision, support de production et analyse d'incidents.",
        "Développement et maintenance d'éléments Angular, Node.js et services backend.",
        'Interaction entre logiciels, équipements, bus de communication et CPMS.',
        'Documentation technique, suivi opérationnel et coordination des corrections.'
      ]
    },
    {
      company: 'CNES',
      role: 'Ingénieur logiciel scientifique — segment sol LISA',
      startDate: '2023',
      endDate: '2025',
      location: 'France',
      bullets: [
        "Développement et consolidation d'éléments liés au segment sol de la mission LISA.",
        'Travail sur la chaîne de données mission et les produits de données L0 à L3.',
        'Développement de CATpyLISA et comparaison de modèles scientifiques.',
        'Validation avec SNR, intervalles de crédibilité, R-hat et ESS.',
        'Tests de non-régression, CI/CD GitLab, documentation Confluence et reproductibilité.',
        'Environnement CNES/ESA et connaissance approfondie du cycle en V.'
      ],
      description: "Règle impérative : l'employeur 2023–2025 doit être affiché uniquement comme CNES."
    },
    {
      company: 'Universiteit Antwerpen',
      role: 'Chercheur postdoctoral — Einstein Telescope',
      startDate: '2021',
      endDate: '2023',
      location: 'Anvers, Belgique',
      bullets: [
        "Développement de pipelines d'analyse multi-configurations pour Einstein Telescope.",
        'Étude des corrélations spatiales du bruit sismique et du bruit newtonien.',
        'Mise en évidence d’impacts majeurs sur certains modèles ET.',
        'Recommandations sur les budgets de bruit et les géométries non co-localisées.',
        'Réduction de bruit non stationnaire avec witness channels et méthodes ML/DL.',
        'Activités LVK de caractérisation des détecteurs et collaboration internationale.'
      ]
    },
    {
      company: "ARTEMIS / Observatoire de la Côte d'Azur",
      role: 'Doctorant en physique — LISA et fonds stochastiques',
      startDate: '2018',
      endDate: '2021',
      location: 'Nice, France',
      bullets: [
        "Doctorat sur les observations cosmologiques de LISA et les fonds stochastiques d'ondes gravitationnelles.",
        'Développement de pipelines MCMC adaptatifs et analyses de Fisher.',
        'Modélisation des signaux cosmologiques, du bruit LISA et des binaires galactiques.',
        'Comparaison de modèles avec DIC, facteurs de Bayes et quantification des incertitudes.',
        'Développement Python scientifique et production de résultats reproductibles.'
      ]
    }
  ],
  education: [
    { school: "Université Côte d'Azur", degree: 'Doctorat en physique', field: 'LISA, cosmologie et ondes gravitationnelles', startDate: '2018', endDate: '2021', location: 'Nice, France' },
    { school: 'Université Paris-Saclay', degree: 'Magistère de physique fondamentale', field: 'Physique fondamentale', startDate: '', endDate: null, location: 'France' },
    { school: 'Observatoire de Paris', degree: "Master d'astrophysique", field: 'Astrophysique', startDate: '', endDate: null, location: 'Paris, France' }
  ],
  skills: {
    languages: ['Français — langue maternelle', 'Anglais — professionnel et scientifique'],
    programming: ['Python', 'NumPy', 'pandas', 'SciPy', 'pytest', 'FastAPI', 'Django', 'Flask', 'SQL', 'TypeScript', 'Angular', 'Node.js', 'REST API', 'Java', 'C', 'C++'],
    tools: ['Git', 'GitLab CI/CD', 'Docker', 'Confluence', 'Jupyter', 'scikit-learn', 'TensorFlow', 'Power BI', 'MCMC', 'Fisher analysis', 'signal processing', 'Bayesian modeling', 'LISA', 'Einstein Telescope', 'LVK', 'segment sol', 'chaîne de données L0-L3', 'cycle en V', 'validation', 'IVVQ', 'documentation', 'reproductibilité', 'coordination technique', 'PMO']
  },
  projects: [
    { name: 'CATpyLISA', description: 'Pipeline scientifique Python pour comparer des modèles LISA et valider des configurations de chaîne de données mission.', technologies: ['Python', 'LISA', 'MCMC', 'R-hat', 'ESS', 'SNR'], startDate: '2023', endDate: '2025' },
    { name: 'Einstein Telescope noise and correlation studies', description: 'Caractérisation du bruit sismique et newtonien, corrélations spatiales et réduction de bruit non stationnaire.', technologies: ['Python', 'signal processing', 'PSD', 'witness channels', 'machine learning'], startDate: '2021', endDate: '2023' },
    { name: 'LISA stochastic-background inference', description: 'Inférence bayésienne de fonds stochastiques avec MCMC adaptatif, Fisher, DIC et facteurs de Bayes.', technologies: ['Python', 'Bayesian inference', 'MCMC', 'Fisher analysis', 'LISA'], startDate: '2018', endDate: '2021' }
  ],
  interests: ['Spatial et segment sol', 'Logiciel scientifique', 'Data science', 'Traitement du signal', 'Python backend', 'Validation système', 'R&D', 'Pilotage technique'],
  contact: { contactFormEnabled: true }
};
