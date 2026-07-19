import { Injectable } from '@nestjs/common';
import { CvAgentDeterministicMatchService } from './cv-agent-deterministic-match.service';
import { CvAgentGeneratorService } from './cv-agent-generator.service';
import { CvAgentMemoryLearningService } from './cv-agent-memory-learning.service';
import { CvAgentProviderService } from './cv-agent-provider.service';

type Input<K extends keyof CvAgentGeneratorService> = CvAgentGeneratorService[K] extends (...args: infer A) => unknown ? A[0] : never;
type JsonRecord = Record<string, unknown>;

@Injectable()
export class CvAgentEnhancedGeneratorService extends CvAgentGeneratorService {
  constructor(
    provider: CvAgentProviderService,
    private readonly matcher: CvAgentDeterministicMatchService,
    private readonly learner: CvAgentMemoryLearningService
  ) { super(provider); }

  override async chat(input: Input<'chat'>) {
    const profile = this.contract(input.profile);
    const result = await super.chat({ ...input, profile });
    const message = [...input.messages].reverse().find((item) => item.role === 'user')?.content;
    if (message) await this.learner.learnAfterSuccessfulChat(profile, message, result.selector);
    return result;
  }

  override async analyze(input: Input<'analyze'>) {
    const profile = this.contract(input.profile);
    const result = await super.analyze({ ...input, profile });
    return { ...result, analysis: this.matcher.enrich(profile, input.offerText, input.role, result.analysis) };
  }

  override generate(input: Input<'generate'>) {
    return super.generate({ ...input, profile: this.contract(input.profile) });
  }

  override proposePublicProfile(input: Input<'proposePublicProfile'>) {
    return super.proposePublicProfile({ ...input, profile: this.contract(input.profile) });
  }

  private contract(profile: JsonRecord): JsonRecord {
    return {
      ...profile,
      mandatoryAgentExecutionContract: {
        readAllPrivateKnowledgeBeforeSelection: true,
        historicalCvPolicy: {
          minimumReferences: 3,
          maximumReferences: 6,
          noMasterCv: true,
          compareEverySelectedReference: true,
          synthesizeSeveralReferences: true,
          neverCopyOneReferenceMechanically: true
        },
        evidencePolicy: {
          offerRequirementNeverBecomesCandidateSkill: true,
          explicitUserStatementIsUsable: true,
          sourceQuoteRequiredForLearnedFact: true,
          askOnlyQuestionsThatCanChangePositioning: true,
          doNotAskKnownInformationAgain: true
        },
        documentPolicy: {
          structuredPlainTextOnly: true,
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
