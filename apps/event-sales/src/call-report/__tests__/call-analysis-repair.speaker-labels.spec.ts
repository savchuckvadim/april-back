import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { parseStoredFocusPasses } from '../services/call-focus-stored.util';
import { fakeGateway } from '../conversation/__tests__/conversation-model.fixture';
import {
    alternatingLabels,
    callArgsOf,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import { REPAIR_LEGACY_SINCE } from '../use-cases/call-analysis-repair.util';
import { CallAnalysisRepairUseCase } from '../use-cases/call-analysis-repair.use-case';

/**
 * Догон разборов и подписи говорящих: проходы неполного прогона копятся в
 * записи вместе с отметкой, шёл ли прогон по расшифровке с подписями (R5,
 * T2: отметка пишется, только когда она что-то меняет); сохранённые проходы,
 * не подошедшие по подписям, заменяются итогом прогона в любом случае (T5);
 * с выключенной настройкой догон читает настройки столько же раз, сколько до
 * разметки (T1).
 */

const DOMAIN = 'gsirk.bitrix24.ru';
const NOW = new Date(REPAIR_LEGACY_SINCE.getTime() + 20 * 60 * 60 * 1000);

const USER_RESULT = {
    incompleteParts: ['movement', 'synthesis'],
    callType: 'cold',
};

const recordWith = (userResult: Record<string, unknown>) => ({
    id: '500',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: 't-1',
    provider: 'call-report-pipeline',
    createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    user_result: userResult,
});

/** Проходы неполной попытки: два из четырёх. */
const FRESH = {
    promptVersion: CALL_REPORT_PROMPT_VERSION,
    passes: { form: { sections: [] }, content: { sections: [] } },
};

/** Сохранённые раньше проходы с подписями: три из четырёх — больше, чем у попытки. */
const KEPT = {
    promptVersion: CALL_REPORT_PROMPT_VERSION,
    passes: {
        form: { sections: [] },
        content: { sections: [] },
        closing: { sections: [] },
    },
    speakerLabels: true,
};

const INCOMPLETE_DTO = {
    callType: 'cold',
    incompleteParts: ['synthesis'],
    extra: { focusPasses: FRESH },
};

interface Options {
    userResult?: Record<string, unknown>;
    /** Итог повторного прогона (подставной сервис переразбора). */
    outcome?: Record<string, unknown>;
    /** Свой сервис переразбора вместо подставного. */
    rerunService?: unknown;
}

function makeUseCase(options: Options = {}) {
    const aiService = {
        findByDomainTypesInPeriod: jest
            .fn()
            .mockResolvedValue([recordWith(options.userResult ?? USER_RESULT)]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue(undefined),
    };
    const rerunService = options.rerunService ?? {
        rerun: jest.fn().mockResolvedValue({
            row: { id: 't-1', domain: DOMAIN, durationSec: '300' },
            dto: INCOMPLETE_DTO,
            usage: {},
            conversation: null,
            ...options.outcome,
        }),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            enabled: true,
            deepAnalysisModel: null,
            speakerLabelsEnabled: false,
            ownOrgNames: [],
        }),
    };
    const useCase = new CallAnalysisRepairUseCase(
        aiService as never,
        rerunService as never,
        { rewrite: jest.fn() } as never,
        {
            listFailed: jest.fn().mockResolvedValue([]),
            dropFailed: jest.fn(),
            attempts: jest.fn().mockResolvedValue(0),
            bumpAttempt: jest.fn().mockResolvedValue(1),
        } as never,
        settingsService as never,
        { orderFor: jest.fn().mockResolvedValue(['vibecode']) } as never,
        { isOpen: jest.fn().mockResolvedValue(false) } as never,
        { dispatch: jest.fn() } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
    );

    return { useCase, aiService, settingsService };
}

/** user_result из единственной записи `update`. */
const writtenOf = (update: jest.Mock): unknown =>
    (callArgsOf(update)[1] as { user_result: unknown }).user_result;

/** Сохранённые проходы из единственной записи `update`. */
const keptOf = (update: jest.Mock) => parseStoredFocusPasses(writtenOf(update));

describe('CallAnalysisRepairUseCase: проходы и подписи говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('отметка подписей у сохранённых проходов (T2)', () => {
        it('прогон шёл с подписями — отметка true', async () => {
            const { useCase, aiService } = makeUseCase({
                outcome: { speakerLabels: true },
            });

            await useCase.repairDomain(DOMAIN, NOW);

            expect(keptOf(aiService.update)).toEqual({
                ...FRESH,
                speakerLabels: true,
            });
        });

        it.each([
            ['без подписей', false],
            ['разметка не подключена', undefined],
        ])(
            '%s, запись без метки — отметки нет (её отсутствие и значит «без подписей»)',
            async (_title, speakerLabels) => {
                const { useCase, aiService } = makeUseCase({
                    outcome: { speakerLabels },
                });

                await useCase.repairDomain(DOMAIN, NOW);

                expect(keptOf(aiService.update)).toEqual(FRESH);
            },
        );

        it('без подписей, а запись помечена подписями — false: без отметки проходы прочитались бы по метке записи', async () => {
            const { useCase, aiService } = makeUseCase({
                userResult: { ...USER_RESULT, extra: { speakerLabels: true } },
                outcome: { speakerLabels: false },
            });

            await useCase.repairDomain(DOMAIN, NOW);

            expect(keptOf(aiService.update)).toEqual({
                ...FRESH,
                speakerLabels: false,
            });
        });
    });

    describe('сохранённые проходы не подошли по подписям (T5)', () => {
        const withKept = { ...USER_RESULT, extra: { focusPasses: KEPT } };

        it('проходов у попытки меньше сохранённых — всё равно заменяют их', async () => {
            const { useCase, aiService } = makeUseCase({
                userResult: withKept,
                outcome: { speakerLabels: false, storedDropped: true },
            });

            await useCase.repairDomain(DOMAIN, NOW);

            expect(keptOf(aiService.update)).toEqual(FRESH);
        });

        it('у попытки проходов нет — сохранённые убираются', async () => {
            const { useCase, aiService } = makeUseCase({
                userResult: withKept,
                outcome: {
                    dto: { callType: 'cold', incompleteParts: ['synthesis'] },
                    speakerLabels: false,
                    storedDropped: true,
                },
            });

            await useCase.repairDomain(DOMAIN, NOW);

            expect(writtenOf(aiService.update)).toEqual(USER_RESULT);
        });

        it('проходы подошли — как раньше: меньше сохранённых — запись не трогается', async () => {
            const { useCase, aiService } = makeUseCase({
                userResult: withKept,
                outcome: { speakerLabels: true },
            });

            await useCase.repairDomain(DOMAIN, NOW);

            expect(aiService.update).not.toHaveBeenCalled();
        });
    });

    it('настройка выключена (T1): с настоящей разметкой — столько же чтений настроек и строк, ни модели, ни записи подписей', async () => {
        const run = async (labelled: boolean) => {
            const store = {
                findPipelineById: jest
                    .fn()
                    .mockResolvedValue(rowWith(unlabelledSegments(2))),
                saveSegments: jest.fn(),
            };
            const focusAnalysis = {
                run: jest.fn().mockResolvedValue(INCOMPLETE_DTO),
            };
            const model = fakeGateway(alternatingLabels);
            const rerunService = new CallAnalysisRerunService(
                store as never,
                focusAnalysis as never,
                {
                    build: jest.fn().mockResolvedValue({}),
                    renderForPrompt: jest.fn().mockReturnValue(''),
                } as never,
                { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
                undefined,
                labelled
                    ? new SpeakerLabelsService(
                          model.gateway as never,
                          store as never,
                      )
                    : undefined,
            );
            const env = makeUseCase({ rerunService });
            await env.useCase.repairDomain(DOMAIN, NOW);

            return { ...env, store, focusAnalysis, model };
        };

        const before = await run(false);
        const after = await run(true);

        expect(after.settingsService.resolve).toHaveBeenCalledTimes(
            before.settingsService.resolve.mock.calls.length,
        );
        expect(after.store.findPipelineById).toHaveBeenCalledTimes(
            before.store.findPipelineById.mock.calls.length,
        );
        expect(after.focusAnalysis.run.mock.calls).toEqual(
            before.focusAnalysis.run.mock.calls,
        );
        expect(after.model.calls).toHaveLength(0);
        expect(after.store.saveSegments).not.toHaveBeenCalled();
        // Выключенная разметка не оставляет следов и в записи разбора.
        expect(keptOf(after.aiService.update)).toEqual(FRESH);
    });
});
