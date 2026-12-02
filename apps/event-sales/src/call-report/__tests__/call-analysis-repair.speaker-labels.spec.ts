import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { parseStoredFocusPasses } from '../services/call-focus-stored.util';
import { REPAIR_LEGACY_SINCE } from '../use-cases/call-analysis-repair.util';
import { CallAnalysisRepairUseCase } from '../use-cases/call-analysis-repair.use-case';

/**
 * Догон разборов и подписи говорящих (R5): проходы неполного прогона
 * копятся в записи вместе с отметкой, шёл ли прогон по расшифровке с
 * подписями, — следующий догон не смешает их с проходом другого вида.
 */

const DOMAIN = 'gsirk.bitrix24.ru';
const NOW = new Date(REPAIR_LEGACY_SINCE.getTime() + 20 * 60 * 60 * 1000);

const RECORD = {
    id: '500',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: 't-1',
    provider: 'call-report-pipeline',
    createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    user_result: {
        incompleteParts: ['movement', 'synthesis'],
        callType: 'cold',
    },
};

const FRESH = {
    promptVersion: CALL_REPORT_PROMPT_VERSION,
    passes: { form: { sections: [] }, content: { sections: [] } },
};

function makeUseCase(speakerLabels: boolean | undefined) {
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue([RECORD]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue(undefined),
    };
    const rerunService = {
        rerun: jest.fn().mockResolvedValue({
            row: { id: 't-1', domain: DOMAIN, durationSec: '300' },
            dto: {
                callType: 'cold',
                incompleteParts: ['synthesis'],
                extra: { focusPasses: FRESH },
            },
            usage: {},
            conversation: null,
            ...(speakerLabels === undefined ? {} : { speakerLabels }),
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
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ enabled: true, deepAnalysisModel: null }),
        } as never,
        { orderFor: jest.fn().mockResolvedValue(['vibecode']) } as never,
        { isOpen: jest.fn().mockResolvedValue(false) } as never,
        { dispatch: jest.fn() } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
    );

    return { useCase, aiService };
}

/** Сохранённые проходы из единственной записи `update`. */
const keptOf = (update: jest.Mock) =>
    parseStoredFocusPasses(
        (
            (update.mock.calls[0] as unknown[])[1] as {
                user_result: unknown;
            }
        ).user_result,
    );

describe('CallAnalysisRepairUseCase: проходы и подписи говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([true, false])(
        'прогон неполный: проходы сохраняются с отметкой speakerLabels=%s',
        async labelled => {
            const { useCase, aiService } = makeUseCase(labelled);

            await useCase.repairDomain(DOMAIN, NOW);

            expect(keptOf(aiService.update)).toEqual({
                ...FRESH,
                speakerLabels: labelled,
            });
        },
    );

    it('разметка не подключена (в итоге прогона нет отметки) — проходы как раньше', async () => {
        const { useCase, aiService } = makeUseCase(undefined);

        await useCase.repairDomain(DOMAIN, NOW);

        expect(keptOf(aiService.update)).toEqual(FRESH);
    });
});
