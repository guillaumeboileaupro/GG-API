import { Injectable } from '@nestjs/common';
import { CvAgentDeterministicMatchService } from './cv-agent-deterministic-match.service';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentProviderService } from './cv-agent-provider.service';

type JsonRecord = Record<string, unknown>;

type ChatInput = Parameters<CvAgentGeneratorService['chat']>[0];
type AnalyzeInput = Parameters<CvAgentGeneratorService['analyze']>[0];
type GenerateInput = Parameters<CvAgentGeneratorService['generate']>[0];
type PublicProfileInput = Parameters<CvAgentGeneratorService['proposePublicProfile']>[0];

@Injectable()
export class CvAgentEnhancedGeneratorService extends CvAgentGeneratorService {
  constructor(
    provider: CvAgentProviderService,
    private readonly deterministicMatch: CvAgentDeterministicMatchService
  ) {
    super(provider);
  }

  override chat(input: ChatInput) {
    return super.chat({ ...input, profile: this.withExecutionContract(input.profile) });
  }

  override async analyze(input: AnalyzeInput) {
    const profile = this.withExecutionContract(input.profile);
    const result = await super.analyze({ ...input, profile });
    return {
      ...result,
      analysis: this.deterministicMatch.enrich(profile, input.offerText, input.role, result.analysis)
    };
  }

  override generate(input: GenerateInput) {
    return super.generate({ ...input, profile: this.withExecutionContract(input.profile) });
  }

  override proposePublicProfile(input: PublicProfileInput) {
    return super.proposePublicProfile({ ...input, profile: this.withExecutionContract(input.profile) });
  }

  private withExecutionContract(profile: JsonRecord): JsonRecord {
    return {
      ...profile,
      mandatoryAgentExecutionContract: {
        readAllPrivateKnowledgeBeforeSelection: true,
        historicalCvPolicy: {
          minimumReferences: 3,
          maximumReferences: 6,
          noMasterCv: true,
          compareEverySelectedReference: true,
          synthesizeBestAnglesFromSeveralReferences: true,
          neverCopyOneReferenceMechanically: true
        },
        evidencePolicy: {
          offerRequirementNeverBecomesCandidateSkill: true,
          explicitUserStatementIsUsable: true,
          sourceQuoteRequiredForLearnedFact: true,
          askOnlyInformationThatCanChangePositioning: true,
          doNotAskKnownInformationAgain: true
        },
        documentPolicy: {
          plainStructuredContentOnly: true,
          noModelLatex: true,
          lockedAltaCvTemplate: true,
          twoPagesMaximum: true,
          factCheckEveryClaim: true,
          rejectPoorEditorialDensity: true
        }
      }
    };
  }
}
