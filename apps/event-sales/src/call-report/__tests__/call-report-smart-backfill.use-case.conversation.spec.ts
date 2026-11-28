import type { SmartBackfillJobData } from '@lib/sales-ai-analytics';
import { CallReportSmartBackfillUseCase } from '../use-cases/call-report-smart-backfill.use-case';
import { ConversationRecordSourceService } from '../conversation/conversation-record-source.service';
import { fakeStore } from '../conversation/__tests__/conversation-source.fixture';
import {
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';

/**
 * Ночное дописывание полей карточек по разбору разговора из нескольких
 * записей: у записи есть блок `conversation` — карточка переписывается с
 * источником разговора (вторым аргументом), без блока — прежним вызовом.
 */

const DOMAIN = 'g.bitrix24.ru';
const NOW = new Date('2026-10-30T09:00:00.000Z');
const DATA: SmartBackfillJobData = {
    domain: DOMAIN,
    mode: 'period',
    from: '2026-10-13',
    to: '2026-10-30',
    source: 'admin',
};

const restored = restoredConversation();
const rows = quoteRows();

const candidate = (id: string) => ({
    id,
    transcription_id: id === '1' ? '2' : 't-9',
    report_item_id: '700',
    in_report: false,
    status: 'done',
    created_at: new Date('2026-10-20T10:00:00.000Z'),
});

function makeUseCase(options: { withRecords: boolean }) {
    const aiService = {
        findSmartWriteCandidates: jest
            .fn()
            .mockResolvedValue([candidate('1'), candidate('2')]),
        findById: jest.fn((id: string) =>
            Promise.resolve({
                id,
                transcription_id: id === '1' ? '2' : 't-9',
                user_result:
                    id === '1'
                        ? { callType: 'cold', conversation: restored.block }
                        : { callType: 'cold' },
                provider: 'claw',
            }),
        ),
    };
    const rewrite = {
        rewrite: jest.fn().mockResolvedValue({ kind: 'written', itemId: 700 }),
    };
    const statusStore = {
        load: jest.fn().mockResolvedValue(null),
        save: jest.fn().mockResolvedValue('s-1'),
    };
    const dispatcher = { dispatch: jest.fn().mockResolvedValue({}) };
    const { store, findPipelineById } = fakeStore(rows);
    const source = { restore: jest.fn().mockResolvedValue(restored.source) };
    const records = new ConversationRecordSourceService(
        store as never,
        source as never,
    );
    const useCase = new CallReportSmartBackfillUseCase(
        aiService as never,
        rewrite as never,
        statusStore as never,
        dispatcher as never,
        options.withRecords ? records : undefined,
    );

    return { useCase, rewrite, findPipelineById, source };
}

describe('CallReportSmartBackfillUseCase: разговор из нескольких записей', () => {
    it('у записи есть блок: карточка переписывается с источником разговора, у записи без блока — прежним вызовом', async () => {
        const { useCase, rewrite } = makeUseCase({ withRecords: true });

        const result = await useCase.execute(DATA, NOW);

        expect(result.done).toBe(2);
        const calls = rewrite.rewrite.mock.calls as unknown[][];
        expect(calls).toHaveLength(2);
        expect(calls[0]).toEqual([
            expect.objectContaining({ id: '1', transcription_id: '2' }),
            restored.source,
        ]);
        // Запись без блока: вызов с одним аргументом, как до склейки записей.
        expect(calls[1]).toHaveLength(1);
        expect(calls[1][0]).toEqual({
            id: '2',
            transcription_id: 't-9',
            user_result: { callType: 'cold' },
            provider: 'claw',
        });
    });

    it('строка расшифровки читается только у записи с блоком', async () => {
        const { useCase, findPipelineById, source } = makeUseCase({
            withRecords: true,
        });

        await useCase.execute(DATA, NOW);

        expect(findPipelineById).toHaveBeenCalledTimes(1);
        expect(findPipelineById).toHaveBeenCalledWith('2');
        expect(source.restore).toHaveBeenCalledWith(rows[1], restored.block);
    });

    it('источника разговора нет (старая сборка без него): прежний вызов у всех записей', async () => {
        const { useCase, rewrite } = makeUseCase({ withRecords: false });

        await useCase.execute(DATA, NOW);

        expect(
            (rewrite.rewrite.mock.calls as unknown[][]).map(
                call => call.length,
            ),
        ).toEqual([1, 1]);
    });

    it('сбой восстановления разговора — исход «не дописано» по этой записи, остальные идут дальше', async () => {
        const { useCase, rewrite, source } = makeUseCase({ withRecords: true });
        source.restore.mockRejectedValue(new Error('база недоступна'));

        const result = await useCase.execute(DATA, NOW);

        expect(result).toMatchObject({ failed: 1, done: 1 });
        expect(rewrite.rewrite).toHaveBeenCalledTimes(1);
    });
});
