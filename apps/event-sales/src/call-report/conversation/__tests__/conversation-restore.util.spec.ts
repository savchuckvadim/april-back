import {
    evidenceOf,
    restoreConversation,
    rewriteCardOf,
} from '../conversation-restore.util';
import { singleSourceOf } from '../conversation-source.util';
import { makeRow } from './conversation-source.fixture';
import { quoteRows, restoredConversation } from './conversation-rerun.fixture';

/**
 * Общие шаги повторных разборов разговора: восстановление по сохранённому
 * составу, сегменты и длительность для сверки цитат, переписывание карточки.
 * У одиночной записи (блока нет) — всегда прежний путь.
 */

const [, mainRow] = quoteRows();
const restored = restoredConversation();
const USER_RESULT = { conversation: restored.block };

describe('restoreConversation', () => {
    it('блок есть: восстановленный источник и состав', async () => {
        const restore = jest.fn().mockResolvedValue(restored.source);

        const result = await restoreConversation(
            { restore },
            mainRow,
            USER_RESULT,
        );

        expect(restore).toHaveBeenCalledWith(mainRow, restored.block);
        expect(result).toEqual({
            block: restored.block,
            source: restored.source,
        });
    });

    it('блока нет — null, источник не зовётся', async () => {
        const restore = jest.fn();

        for (const userResult of [
            { callType: 'cold' },
            null,
            undefined,
            'x',
            { conversation: { records: [] } },
        ]) {
            expect(
                await restoreConversation({ restore }, mainRow, userResult),
            ).toBeNull();
        }
        expect(restore).not.toHaveBeenCalled();
    });

    it('источника восстановления нет — null (разбор по одной записи)', async () => {
        expect(
            await restoreConversation(undefined, mainRow, USER_RESULT),
        ).toBeNull();
    });

    it('запись состава не нашлась и источник откатился к одиночной записи — null', async () => {
        const restore = jest.fn().mockResolvedValue(singleSourceOf(mainRow));

        expect(
            await restoreConversation({ restore }, mainRow, USER_RESULT),
        ).toBeNull();
    });

    it('сбой хранилища пробрасывается', async () => {
        const restore = jest.fn().mockRejectedValue(new Error('база'));

        await expect(
            restoreConversation({ restore }, mainRow, USER_RESULT),
        ).rejects.toThrow('база');
    });
});

describe('evidenceOf', () => {
    it('разговор: сегменты и длительность всего разговора на общей оси', () => {
        const evidence = evidenceOf(mainRow, restored);

        expect(evidence.durationSec).toBe(120);
        expect(evidence.segments).toBe(restored.source.segments);
        expect(evidence.segments?.length).toBe(4);
    });

    it('одиночная запись (null и undefined): длительность и сегменты самой записи', () => {
        for (const none of [null, undefined]) {
            expect(evidenceOf(mainRow, none)).toEqual({
                durationSec: 60,
                segments: mainRow.segments,
            });
        }
    });

    it('у одиночной записи без длительности — null, как у приёма', () => {
        const row = makeRow(3, { durationSec: null, segments: null });

        expect(evidenceOf(row, null)).toEqual({
            durationSec: null,
            segments: null,
        });
    });
});

describe('rewriteCardOf', () => {
    const record = {
        id: '18',
        transcription_id: '2',
        user_result: {},
        provider: 'p',
    };

    it('разговор: вторым аргументом уходит источник разговора', async () => {
        const rewrite = jest
            .fn()
            .mockResolvedValue({ kind: 'written', itemId: 1 });

        const outcome = await rewriteCardOf({ rewrite }, record, restored);

        expect(rewrite).toHaveBeenCalledWith(record, restored.source);
        expect(outcome).toEqual({ kind: 'written', itemId: 1 });
    });

    it('одиночная запись: вызов прежний, с одним аргументом', async () => {
        const rewrite = jest
            .fn()
            .mockResolvedValue({ kind: 'written', itemId: 1 });

        await rewriteCardOf({ rewrite }, record, null);
        await rewriteCardOf({ rewrite }, record, undefined);

        expect(rewrite).toHaveBeenCalledTimes(2);
        expect(
            (rewrite.mock.calls as unknown[][]).map(call => call.length),
        ).toEqual([1, 1]);
    });
});
