export const GUILLAUME_KNOWLEDGE_OWNER_EMAIL = 'guillaume.boileaupro@gmail.com';

export const GUILLAUME_AGENT_WORKFLOW_RULES: Record<string, unknown> = {
  access: { ownerOnly: true },
  knowledge: {
    completeDecisionProfile: true,
    confirmedMemoryFacts: true,
    scanHistoricalCvs: true,
    singleMasterCv: false,
    referenceCvCount: { min: 3, max: 6 },
    exactQuoteForLearnedFacts: true
  },
  matching: {
    analyzeBeforeDrafting: true,
    decisionSemantics: ['yes', 'partial', 'no_evidence', 'avoid_claim'],
    askOnlyMaterialMissingInformation: true
  },
  writing: {
    factualOnly: true,
    compareDensityWithReferences: true,
    lockedAltaCvTemplate: true,
    modelWritesLatex: false,
    reverseChronologicalOrder: true,
    cnesEmployerLabel: 'CNES',
    preservePublicCvAppearance: true
  },
  workflow: {
    order: ['conversation', 'offer-analysis', 'questions', 'approval', 'generation', 'revision'],
    providePdfAndTexDownloads: true,
    persistMessageAfterProviderSuccess: true
  }
};
