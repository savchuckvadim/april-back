import { CallAnalysisRepairUseCase } from '../use-cases/call-analysis-repair.use-case';
import { REPAIR_LEGACY_SINCE } from '../use-cases/call-analysis-repair.util';
import {
    FIRST_QUOTE,
    dtoWithFirstRecordQuote,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';

/**
 * Догон разборов по разговору из нескольких записей: цитата из первой записи
 * с секундой на общей оси проходит сверку, новая запись разбора сохраняет
 * состав разговора, карточка переписывается с источником разговора. Ранняя
 * запись с пометкой в очередь «не разобрано» не ставится. Без блока в разборе
 * поведение прежнее (call-analysis-repair.use-case.spec).
 */

const DOMAIN = 'test.bitrix24.ru';
const NOW = new Date(REPAIR_LEGACY_SINCE.getTime() + 20 * 60 * 60 * 1000);
const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();

const partialRecord = (userResult: Record<string, unknown>) => ({
    id: '500',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: '2',
    provider: 'call-report-pipeline',
    report_item_id: '777',
    activity_id: '502',
    createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    user_result: {
        incompleteParts: ['movement', 'synthesis'],
        callType: 'cold',
        sections: [{ section: 'GREETING' }],
        ...userResult,
    },
});

function makeDeps(options: {
    record: ReturnType<typeof partialRecord>;
    withConversation: boolean;
}) {
    const aiService = {
        findByDomainTypesInPeriod: jest
            .fn()
            .mockResolvedValue([options.record]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        create: jest.fn((dto: Record<string, unknown>) =>
            Promise.resolve({
                ...dto,
                id: '501',
                transcription_id: '2',
                provider: 'reanalysis',
            }),
        ),
        update: jest.fn().mockResolvedValue(undefined),
    };
    const rerunService = {
        rerun: jest.fn().mockResolvedValue({
            row: MAIN_ROW,
            dto: dtoWithFirstRecordQuote(),
            usage: {},
            conversation: options.withConversation ? restored : null,
        }),
    };
    const smartRewrite = {
        rewrite: jest.fn().mockResolvedValue({ kind: 'written', itemId: 777 }),
    };
    const store = {
        listFailed: jest.fn().mockResolvedValue([]),
        dropFailed: jest.fn().mockResolvedValue(undefined),
        attempts: jest.fn().mockResolvedValue(0),
        bumpAttempt: jest.fn().mockResolvedValue(1),
    };
    const queueDispatcher = { dispatch: jest.fn().mockResolvedValue({}) };
    const useCase = new CallAnalysisRepairUseCase(
        aiService as never,
        rerunService as never,
        smartRewrite as never,
        store as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ enabled: true, deepAnalysisModel: null }),
        } as never,
        { orderFor: jest.fn().mockResolvedValue(['vibecode']) } as never,
        { isOpen: jest.fn().mockResolvedValue(false) } as never,
        queueDispatcher as never,
        {
            resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }),
        } as never,
    );

    return {
        useCase,
        aiService,
        rerunService,
        smartRewrite,
        store,
        queueDispatcher,
    };
}

/** Тело записи разбора, созданной догоном (то, что нужно проверкам). */
interface CreatedResult {
    reanalysisOf?: string;
    conversation?: unknown;
    needItems: { quote: string; startSec: number | null }[];
}

const createdResult = (
    aiService: ReturnType<typeof makeDeps>['aiService'],
): CreatedResult =>
    (aiService.create.mock.calls[0][0] as { user_result: CreatedResult })
        .user_result;

describe('догон неполного разбора разговора из нескольких записей', () => {
    const conversationRecord = () =>
        partialRecord({ conversation: restored.block });

    it('в переразбор уходит разбор-источник с составом (по нему восстановится склейка)', async () => {
        const { useCase, rerunService } = makeDeps({
            record: conversationRecord(),
            withConversation: true,
        });

        await useCase.repairDomain(DOMAIN, NOW);

        expect(rerunService.rerun).toHaveBeenCalledWith(
            expect.objectContaining({
                transcriptionId: '2',
                source: expect.objectContaining({
                    conversation: restored.block,
                }) as unknown,
            }),
        );
    });

    it('цитата из первой записи с секундой на общей оси проходит сверку', async () => {
        const { useCase, aiService } = makeDeps({
            record: conversationRecord(),
            withConversation: true,
        });

        const result = await useCase.repairDomain(DOMAIN, NOW);

        expect(result.repaired).toBe(1);
        expect(createdResult(aiService).needItems[0]).toMatchObject({
            quote: FIRST_QUOTE,
            startSec: 30,
        });
    });

    it('те же данные по одной записи: цитаты первой записи там нет, место снимается', async () => {
        const { useCase, aiService } = makeDeps({
            record: partialRecord({}),
            withConversation: false,
        });

        await useCase.repairDomain(DOMAIN, NOW);

        expect(createdResult(aiService).needItems[0].startSec).toBeNull();
    });

    it('новая запись разбора сохраняет состав разговора прежней, прежняя — superseded', async () => {
        const { useCase, aiService } = makeDeps({
            record: conversationRecord(),
            withConversation: true,
        });

        await useCase.repairDomain(DOMAIN, NOW);

        expect(createdResult(aiService)).toMatchObject({
            reanalysisOf: '500',
            conversation: restored.block,
        });
        expect(aiService.create.mock.calls[0][0]).toMatchObject({
            report_item_id: '777',
            activity_id: '502',
        });
        expect(aiService.update).toHaveBeenCalledWith(
            '500',
            expect.objectContaining({ status: 'superseded' }),
        );
    });

    it('карточка переписывается с источником разговора вторым аргументом', async () => {
        const { useCase, smartRewrite } = makeDeps({
            record: conversationRecord(),
            withConversation: true,
        });

        await useCase.repairDomain(DOMAIN, NOW);

        expect(smartRewrite.rewrite).toHaveBeenCalledTimes(1);
        const [record, source] = smartRewrite.rewrite.mock.calls[0] as [
            { id: string; transcription_id: string },
            unknown,
        ];
        expect(record).toMatchObject({ id: '501', transcription_id: '2' });
        expect(source).toBe(restored.source);
    });

    it('одиночная запись: блока в новой записи нет, карточка переписывается прежним вызовом (один аргумент)', async () => {
        const { useCase, aiService, smartRewrite } = makeDeps({
            record: partialRecord({}),
            withConversation: false,
        });

        await useCase.repairDomain(DOMAIN, NOW);

        expect(createdResult(aiService).conversation).toBeUndefined();
        expect(
            (smartRewrite.rewrite.mock.calls as unknown[][]).map(
                call => call.length,
            ),
        ).toEqual([1]);
    });
});

describe('догон упавших разборов: ранняя запись разговора', () => {
    const failedEntry = (id: string) => ({
        payload: {
            domain: DOMAIN,
            activityId: 501,
            dealId: 5,
            transcriptionId: id,
        },
        failedAt: new Date(NOW.getTime() - 30 * 60 * 1000).toISOString(),
    });

    const setup = (records: unknown[]) => {
        const deps = makeDeps({
            record: partialRecord({}),
            withConversation: false,
        });
        deps.aiService.findByDomainTypesInPeriod.mockResolvedValue([]);
        deps.aiService.findByTranscriptionIds.mockResolvedValue(records);
        deps.store.listFailed.mockResolvedValue([failedEntry('1')]);

        return { ...deps, dispatch: deps.queueDispatcher.dispatch };
    };

    it('у записи действующая пометка: отметка «не разобрано» снимается, в очередь не ставится, попытка не тратится', async () => {
        const { useCase, store, dispatch } = setup([
            {
                id: '30',
                type: 'conversation-record',
                status: 'done',
                transcription_id: '1',
                user_result: { mainTranscriptionId: 2, order: 1 },
            },
        ]);

        const result = await useCase.repairDomain(DOMAIN, NOW);

        expect(result.requeued).toBe(0);
        expect(dispatch).not.toHaveBeenCalled();
        expect(store.dropFailed).toHaveBeenCalledWith(DOMAIN, '1');
        expect(store.bumpAttempt).not.toHaveBeenCalled();
    });

    it('пометка снята (superseded) — запись обычная: ставится в очередь заново', async () => {
        const { useCase, dispatch } = setup([
            {
                id: '30',
                type: 'conversation-record',
                status: 'superseded',
                transcription_id: '1',
                user_result: { mainTranscriptionId: 2, order: 1 },
            },
        ]);

        const result = await useCase.repairDomain(DOMAIN, NOW);

        expect(result.requeued).toBe(1);
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('записей нет вовсе: поведение прежнее — в очередь', async () => {
        const { useCase, dispatch } = setup([]);

        const result = await useCase.repairDomain(DOMAIN, NOW);

        expect(result.requeued).toBe(1);
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
});
