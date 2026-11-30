import {
    FIRST_QUOTE,
    dtoWithFirstRecordQuote,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';
import {
    NOW,
    PERIOD,
    liteRow,
    makeUseCase,
    oldRecord,
} from './call-report-reanalyze.fixture';

/**
 * Переразбор истории по разговору из нескольких записей: цитата из первой
 * записи с секундой на общей оси проходит сверку, новая запись разбора
 * сохраняет состав разговора прежней. У одиночной записи — как раньше.
 */

const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();

/** Прежний разбор разговора: состав в user_result. */
const conversationRecord = () => {
    const record = oldRecord('1', 't-1', null);

    return {
        ...record,
        user_result: { ...record.user_result, conversation: restored.block },
    };
};

const setup = (withConversation: boolean) => {
    const env = makeUseCase({
        rows: [liteRow('t-1', '317')],
        records: [
            withConversation
                ? conversationRecord()
                : oldRecord('1', 't-1', null),
        ],
    });
    env.rerunService.rerun.mockResolvedValue({
        row: MAIN_ROW,
        dto: dtoWithFirstRecordQuote(),
        usage: { tokens_count: 1200, price: 1.8 },
        conversation: withConversation ? restored : null,
    });

    return env;
};

/** Тело новой записи разбора. */
interface CreatedResult {
    reanalysisOf?: string;
    conversation?: unknown;
    needItems: { quote: string; startSec: number | null }[];
}

/** Новая запись agent-analysis переразбора (кроме прежней № 1; в хранилище есть и записи статуса прогона). */
const createdResult = (env: ReturnType<typeof setup>): CreatedResult =>
    (
        env.ofType('agent-analysis').find(record => record.id !== '1') as {
            user_result: CreatedResult;
        }
    ).user_result;

describe('CallReportReanalyzeUseCase: разговор из нескольких записей', () => {
    afterEach(() => jest.restoreAllMocks());

    it('в повторный прогон уходит разбор-источник с составом разговора', async () => {
        const env = setup(true);

        await env.useCase.execute(PERIOD, NOW);

        expect(env.rerunService.rerun).toHaveBeenCalledWith(
            expect.objectContaining({
                transcriptionId: 't-1',
                source: expect.objectContaining({
                    conversation: restored.block,
                }) as unknown,
            }),
        );
    });

    it('цитата из первой записи с секундой на общей оси проходит сверку', async () => {
        const env = setup(true);

        const result = await env.useCase.execute(PERIOD, NOW);

        expect(result.done).toBe(1);
        expect(createdResult(env).needItems[0]).toMatchObject({
            quote: FIRST_QUOTE,
            startSec: 30,
        });
    });

    it('новая запись разбора сохраняет состав разговора прежней; прежняя — superseded', async () => {
        const env = setup(true);

        await env.useCase.execute(PERIOD, NOW);

        expect(createdResult(env)).toMatchObject({
            reanalysisOf: '1',
            conversation: restored.block,
        });
        expect(env.db.find(record => record.id === '1')?.status).toBe(
            'superseded',
        );
    });

    it('одиночная запись: цитата первой записи по её сегментам не находится (место снимается), блока в записи нет', async () => {
        const env = setup(false);

        await env.useCase.execute(PERIOD, NOW);

        expect(createdResult(env).needItems[0].startSec).toBeNull();
        expect(createdResult(env).conversation).toBeUndefined();
    });
});
