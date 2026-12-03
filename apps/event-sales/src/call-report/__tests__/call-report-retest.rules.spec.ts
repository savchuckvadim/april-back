import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import {
    analysisRulesDiffer,
    recordRulesTagOf,
    retestVersionsOf,
} from '../use-cases/call-report-retest-rules.util';
import { CallReportRetestUseCase } from '../use-cases/call-report-retest.use-case';

/**
 * Test-retest и правила разбора портала (ревью 03.12.2026): пара «оригинал
 * без правила — повтор с правилом» (или наоборот) в согласие оценщика не
 * идёт и считается отдельно, как пары с разной разметкой говорящих; запись
 * повтора несёт метку правил в версиях.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-03T10:00:00.000Z');
const TAG = 'cold-demo@1';
const BASE_VERSIONS = {
    prompt: CALL_REPORT_PROMPT_VERSION,
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

const analysis = (score: number, rules?: string) => ({
    callType: 'cold',
    productive: true,
    weightedScore: score,
    sections: [{ section: 'GREETING', relevance: 100, score: 7 }],
    versions: {
        prompt: CALL_REPORT_PROMPT_VERSION,
        ...(rules ? { rules } : {}),
    },
    summary: 'резюме',
});

/** Прогон test-retest по двум оригиналам; повтор фокус-разбора — с меткой `rerunTag`. */
function makeUseCase(originalTags: (string | undefined)[], rerunTag?: string) {
    const created: Record<string, unknown>[] = [];
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue(
            originalTags.map((rules, index) => ({
                id: String(index + 1),
                type: 'agent-analysis',
                transcription_id: `t-${index + 1}`,
                status: 'done',
                user_result: analysis(70, rules),
            })),
        ),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        findByDomainTypeKeys: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation((dto: Record<string, unknown>) => {
            created.push(dto);
            return Promise.resolve({ id: String(created.length) });
        }),
        update: jest.fn().mockResolvedValue({}),
    };
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({
            ...analysis(60),
            ...(rerunTag ? { rulesTag: rerunTag } : {}),
        }),
    };
    const rerunService = new CallAnalysisRerunService(
        {
            findPipelineById: jest.fn().mockImplementation((id: string) =>
                Promise.resolve({
                    id,
                    domain: DOMAIN,
                    text: 'расшифровка',
                }),
            ),
        } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({ certainty: 'high' }),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        { resolvePricing: jest.fn().mockResolvedValue(0) } as never,
    );
    const useCase = new CallReportRetestUseCase(
        aiService as never,
        rerunService,
        {
            resolve: jest.fn().mockResolvedValue({ deepAnalysisModel: null }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
    );
    const reruns = () =>
        created.filter(record => record.type === 'agent-analysis-retest');
    return { useCase, reruns };
}

describe('test-retest: метка правил разбора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('метка записи и сравнение: нет метки и пустая — одно и то же', () => {
        expect(recordRulesTagOf({ versions: { rules: TAG } })).toBe(TAG);
        expect(recordRulesTagOf({ versions: {} })).toBeNull();
        expect(recordRulesTagOf(null)).toBeNull();
        expect(
            analysisRulesDiffer({ versions: {} }, { versions: { rules: '' } }),
        ).toBe(false);
        expect(
            analysisRulesDiffer({ versions: {} }, { versions: { rules: TAG } }),
        ).toBe(true);
        expect(retestVersionsOf(BASE_VERSIONS, {})).toBe(BASE_VERSIONS);
        expect(retestVersionsOf(BASE_VERSIONS, { rulesTag: TAG })).toEqual({
            ...BASE_VERSIONS,
            rules: TAG,
        });
    });

    it('оригиналы без правила, повтор с правилом — пары не в согласии, считаются отдельно; запись повтора несёт метку', async () => {
        const { useCase, reruns } = makeUseCase([undefined, undefined], TAG);

        const result = await useCase.execute({ domain: DOMAIN }, NOW);

        expect(result).toMatchObject({
            rerun: 2,
            pairs: 0,
            rulesMismatch: 2,
            speakerLabelsMismatch: 0,
            reused: 0,
            reportId: null,
        });
        for (const record of reruns()) {
            expect(record.user_result).toMatchObject({
                versions: { rules: TAG },
            });
        }
    });

    it('метка одинаковая (или её нет у обоих) — пары в согласии, как раньше', async () => {
        const withRules = makeUseCase([TAG, TAG], TAG);
        await expect(
            withRules.useCase.execute({ domain: DOMAIN }, NOW),
        ).resolves.toMatchObject({ pairs: 2, rulesMismatch: 0 });

        const without = makeUseCase([undefined, undefined]);
        await expect(
            without.useCase.execute({ domain: DOMAIN }, NOW),
        ).resolves.toMatchObject({ pairs: 2, rulesMismatch: 0 });
        for (const record of without.reruns()) {
            expect(
                (record.user_result as { versions: object }).versions,
            ).not.toHaveProperty('rules');
        }
    });
});
