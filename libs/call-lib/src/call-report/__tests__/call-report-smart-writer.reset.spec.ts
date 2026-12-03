import {
    COLD_REANALYSIS,
    makeBitrix,
    NOT_ASSESSED_TEXTS,
    RESETS,
    rowSizeError,
    sentOf,
    writerOf,
} from './fixtures/smart-writer.fixture';

/**
 * Запись в существующую карточку снимает показатели, которые новый разбор
 * оставил пустыми (null), — и только при обновлении: создание и
 * дописывающие проходы с неполным входом пишут то же, что раньше; сбросы
 * переживают деградацию под лимит строки и не трогают связи и ленту.
 */

const RESET_KEYS = Object.keys(RESETS);

describe('CallReportSmartWriterService: снятие показателей при переразборе', () => {
    it('создание новой карточки: null не уходит, запрос как без этих полей плюс «Не оценивался»', async () => {
        const withNulls = makeBitrix(null);
        await writerOf(withNulls).writer.addItem(COLD_REANALYSIS);
        const plain = makeBitrix(null);
        await writerOf(plain).writer.addItem({
            activityId: '101',
            callType: 'cold',
            summary: COLD_REANALYSIS.summary,
        });

        const sent = sentOf(withNulls.item.add, 0, 1);
        RESET_KEYS.forEach(key => expect(sent).not.toHaveProperty(key));
        expect(sent).toEqual({
            ...sentOf(plain.item.add, 0, 1),
            ...NOT_ASSESSED_TEXTS,
        });
        expect(withNulls.item.update).not.toHaveBeenCalled();
    });

    it('addItem по найденной карточке (upsert): null снимает поля', async () => {
        const bitrix = makeBitrix(42);
        await writerOf(bitrix).writer.addItem(COLD_REANALYSIS);

        expect(bitrix.item.add).not.toHaveBeenCalled();
        expect(sentOf(bitrix.item.update)).toMatchObject({
            ...RESETS,
            ...NOT_ASSESSED_TEXTS,
        });
    });

    it('updateExisting (перезапись карточки): null снимает поля', async () => {
        const bitrix = makeBitrix(42);
        await writerOf(bitrix).writer.updateExisting(COLD_REANALYSIS);

        expect(sentOf(bitrix.item.update)).toMatchObject({
            ...RESETS,
            ...NOT_ASSESSED_TEXTS,
            ufCrm128CallType: 50,
        });
    });

    it('дописывающий проход с неполным входом: в запросе только его поля', async () => {
        const bitrix = makeBitrix(42);
        await writerOf(bitrix).writer.updateExisting({
            activityId: '101',
            kpiItem: { itemId: '9001', status: 'confirmed' },
            recommendations: 'Отправить КП',
        });

        expect(Object.keys(sentOf(bitrix.item.update)).sort()).toEqual(
            [
                'ufCrm128ActivityId',
                'ufCrm128KpiItemId',
                'ufCrm128KpiItemStatus',
                'ufCrm128Recommendations',
            ].sort(),
        );
    });

    it('лимит строки: сбросы остаются в каждом урезанном варианте, в ленту не уходят', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update
            .mockRejectedValueOnce(rowSizeError())
            .mockRejectedValueOnce(rowSizeError())
            .mockRejectedValueOnce(rowSizeError())
            .mockRejectedValueOnce(rowSizeError())
            .mockResolvedValue({ result: {} });
        const { writer } = writerOf(bitrix);
        await writer.updateExisting({
            ...COLD_REANALYSIS,
            summary: 'р'.repeat(3000),
            scoreExplanation: 'о'.repeat(3000),
            transcript: 'т'.repeat(60_000),
        });

        // Все пять вариантов: от «все поля» до «минимум».
        expect(bitrix.item.update).toHaveBeenCalledTimes(5);
        for (let call = 0; call < 5; call++) {
            expect(sentOf(bitrix.item.update, call)).toMatchObject({
                ...RESETS,
                ...NOT_ASSESSED_TEXTS,
            });
        }
        const minimal = sentOf(bitrix.item.update, 4);
        // Длинные тексты в минимуме выброшены, сбросы — нет.
        expect(minimal).not.toHaveProperty('ufCrm128ScoreExplanation');
        expect(writer.lastUpdateFailure).toBeNull();
        const comments = bitrix.timeline.addTimelineComment.mock.calls.map(
            call => (call as { COMMENT: string }[])[0].COMMENT,
        );
        expect(comments.length).toBeGreaterThan(0);
        comments.forEach(comment =>
            expect(comment).toMatch(/Резюме звонка|Объяснение оценки/),
        );
    });

    it('сбросы не меняют проверку связей и ленту: тревог нет, комментариев нет', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update.mockResolvedValue({
            result: {
                item: { id: 42, parentId2: '555', ufCrm128DealMain: '555' },
            },
        });
        const { writer, error } = writerOf(bitrix);
        await writer.updateExisting({ ...COLD_REANALYSIS, mainDealId: 555 });

        expect(sentOf(bitrix.item.update)).toMatchObject({
            ...RESETS,
            parentId2: 555,
        });
        expect(error).not.toHaveBeenCalled();
        expect(bitrix.timeline.addTimelineComment).not.toHaveBeenCalled();
    });
});
