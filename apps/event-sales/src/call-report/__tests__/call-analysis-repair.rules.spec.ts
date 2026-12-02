import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import type { StoredFocusPasses } from '../services/call-focus-stored.util';
import { CallAnalysisRepairUseCase } from '../use-cases/call-analysis-repair.use-case';
import { REPAIR_LEGACY_SINCE } from '../use-cases/call-analysis-repair.util';
import { RULES_DOMAIN } from './analysis-rules.fixture';

/**
 * Догон неполного разбора и правила разбора портала (02.12.2026): проходы,
 * сохранённые с другим набором правил, не смешиваются — разбор целиком;
 * проходы без метки на портале без правил (весь сегодняшний прод) уходят в
 * переразбор, как раньше, — после выкладки массового переразбора нет.
 */

const NOW = new Date(REPAIR_LEGACY_SINCE.getTime() + 20 * 60 * 60 * 1000);

/** Проходы, сохранённые до правил: без поля `rules`. */
const LEGACY: StoredFocusPasses = {
    promptVersion: CALL_REPORT_PROMPT_VERSION,
    passes: {
        form: { sections: [{ section: 'GREETING' }] },
        movement: { sections: [] },
    },
};

/** Догон с подставными зависимостями: одна неполная запись с проходами `stored`. */
const makeRepair = (
    stored: StoredFocusPasses,
    analysisRules: string[] | undefined,
    attemptDto: Record<string, unknown>,
    callType = 'cold',
) => {
    const record = {
        id: '500',
        type: 'agent-analysis',
        status: 'done',
        transcription_id: 't-1',
        provider: 'call-report-pipeline',
        createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
        user_result: {
            incompleteParts: ['content'],
            callType,
            extra: { focusPasses: stored },
        },
    };
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue([record]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({
            id: '501',
            transcription_id: 't-1',
            user_result: {},
            provider: 'reanalysis',
        }),
        update: jest.fn().mockResolvedValue(undefined),
    };
    const rerunService = {
        rerun: jest.fn().mockResolvedValue({
            row: { id: 't-1', domain: RULES_DOMAIN, durationSec: 300 },
            dto: attemptDto,
            usage: {},
        }),
    };
    const useCase = new CallAnalysisRepairUseCase(
        aiService as never,
        rerunService as never,
        {
            rewrite: jest.fn().mockResolvedValue({ kind: 'written' }),
        } as never,
        {
            listFailed: jest.fn().mockResolvedValue([]),
            attempts: jest.fn().mockResolvedValue(0),
            bumpAttempt: jest.fn().mockResolvedValue(1),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                enabled: true,
                deepAnalysisModel: null,
                ...(analysisRules ? { analysisRules } : {}),
            }),
        } as never,
        { orderFor: jest.fn().mockResolvedValue(['vibecode']) } as never,
        { isOpen: jest.fn().mockResolvedValue(false) } as never,
        { dispatch: jest.fn() } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
    );
    const rerunInput = (): Record<string, unknown> =>
        (rerunService.rerun.mock.calls[0] as [Record<string, unknown>])[0];
    return { useCase, aiService, rerunInput };
};

describe('догон неполного разбора и правила разбора портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const COMPLETE = { callType: 'cold', incompleteParts: [] };

    it.each([undefined, []])(
        'проходы без метки, правил нет (настройки %j) — уходят в переразбор, как раньше',
        async analysisRules => {
            const { useCase, rerunInput } = makeRepair(
                LEGACY,
                analysisRules,
                COMPLETE,
            );

            await useCase.repairDomain(RULES_DOMAIN, NOW);

            expect(rerunInput().stored).toEqual(LEGACY);
        },
    );

    it('проходы без метки, правило включено — разбор целиком', async () => {
        const { useCase, rerunInput } = makeRepair(
            LEGACY,
            ['cold_demo'],
            COMPLETE,
        );

        await useCase.repairDomain(RULES_DOMAIN, NOW);

        expect(rerunInput()).not.toHaveProperty('stored');
    });

    it('презентация на портале с правилом: блока в её задании нет — проходы без метки берутся', async () => {
        const { useCase, rerunInput } = makeRepair(
            LEGACY,
            ['cold_demo'],
            COMPLETE,
            'presentation',
        );

        await useCase.repairDomain(RULES_DOMAIN, NOW);

        expect(rerunInput().stored).toEqual(LEGACY);
    });

    it('проходы с правилами, правила выключили — разбор целиком', async () => {
        const { useCase, rerunInput } = makeRepair(
            { ...LEGACY, rules: 'cold-demo@1' },
            [],
            COMPLETE,
        );

        await useCase.repairDomain(RULES_DOMAIN, NOW);

        expect(rerunInput()).not.toHaveProperty('stored');
    });

    it('сброшены по правилам, попытка опять неполная — её проходы заменяют сохранённые, даже если их меньше', async () => {
        const fresh = {
            promptVersion: CALL_REPORT_PROMPT_VERSION,
            passes: { form: { sections: [] } },
            rules: 'cold-demo@1',
        };
        const { useCase, aiService } = makeRepair(LEGACY, ['cold_demo'], {
            callType: 'cold',
            incompleteParts: ['content', 'movement'],
            extra: { focusPasses: fresh },
        });

        await useCase.repairDomain(RULES_DOMAIN, NOW);

        expect(aiService.create).not.toHaveBeenCalled();
        expect(aiService.update).toHaveBeenCalledWith('500', {
            user_result: {
                incompleteParts: ['content'],
                callType: 'cold',
                extra: { focusPasses: fresh },
            },
        });
    });
});
