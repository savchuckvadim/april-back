import { CallReportSmartWriterService } from '../services/call-report-smart-writer.service';
import { CallReportSmartInfo } from '../services/call-report-smart-resolver.service';
import { CallReportSmartItemInput } from '../services/call-report-smart-writer.types';

/**
 * Запись в существующую карточку снимает показатели, которые новый разбор
 * оставил пустыми (null), — и только при обновлении: создание и
 * дописывающие проходы с неполным входом пишут то же, что раньше; сбросы
 * переживают деградацию под лимит строки и не трогают связи и ленту.
 */
const SMART_INFO: CallReportSmartInfo = {
    entityTypeId: 1056,
    typeId: 128,
    ufKeyByCode: {},
    enumItems: {
        CALL_TYPE: { presentation: 51, cold: 50 },
        KPI_ITEM_STATUS: { confirmed: 60 },
    },
};

const makeBitrix = (existingId: number | null) => ({
    item: {
        add: jest.fn().mockResolvedValue({ result: { item: { id: 7 } } }),
        list: jest.fn().mockResolvedValue({
            result: { items: existingId ? [{ id: existingId }] : [] },
        }),
        update: jest.fn().mockResolvedValue({ result: {} }),
    },
    timeline: { addTimelineComment: jest.fn().mockResolvedValue({}) },
});

type Bitrix = ReturnType<typeof makeBitrix>;

/** Писатель с заглушённым журналом; error — шпион тревог. */
const writerOf = (bitrix: Bitrix) => {
    const writer = new CallReportSmartWriterService(
        bitrix as never,
        SMART_INFO,
    );
    const logger = (
        writer as unknown as {
            logger: { log: () => void; warn: () => void; error: () => void };
        }
    ).logger;
    jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = jest
        .spyOn(logger, 'error')
        .mockImplementation(() => undefined);
    return { writer, error };
};

const sentOf = (mock: jest.Mock, call = 0, arg = 2): Record<string, unknown> =>
    (mock.mock.calls[call] as unknown[])[arg] as Record<string, unknown>;

/** Переразбор холодного звонка: чек-листы и процент сняты правилами. */
const COLD_REANALYSIS: CallReportSmartItemInput = {
    activityId: '101',
    callType: 'cold',
    summary: 'Холодный звонок, договорились о показе',
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
    scriptCompliance: null,
};

const RESETS = {
    ufCrm128HvostDone: 0,
    ufCrm128HvostAnalysis: '',
    ufCrm128HvostDesire: 0,
    ufCrm128HvostOffered: 0,
    ufCrm128HvostPriceReaction: 0,
    ufCrm128HvostDecisionProcess: 0,
    ufCrm128HvostDecisionWay: 0,
    ufCrm128FiveKDone: 0,
    ufCrm128FiveKAnalysis: '',
    ufCrm128FiveKClient: 0,
    ufCrm128FiveKCompany: 0,
    ufCrm128FiveKColleagues: 0,
    ufCrm128FiveKCompetitor: 0,
    ufCrm128FiveKCriteria: 0,
    ufCrm128ScriptCompliance: '',
} as const;

const RESET_KEYS = Object.keys(RESETS);

const rowSizeError = (): Error =>
    new Error('Mysql query error: (1118) Row size too large (> 8126)');

describe('CallReportSmartWriterService: снятие показателей при переразборе', () => {
    it('создание новой карточки: null не уходит, запрос как без этих полей', async () => {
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
        expect(sent).toEqual(sentOf(plain.item.add, 0, 1));
        expect(withNulls.item.update).not.toHaveBeenCalled();
    });

    it('addItem по найденной карточке (upsert): null снимает поля', async () => {
        const bitrix = makeBitrix(42);
        await writerOf(bitrix).writer.addItem(COLD_REANALYSIS);

        expect(bitrix.item.add).not.toHaveBeenCalled();
        expect(sentOf(bitrix.item.update)).toMatchObject(RESETS);
    });

    it('updateExisting (перезапись карточки): null снимает поля', async () => {
        const bitrix = makeBitrix(42);
        await writerOf(bitrix).writer.updateExisting(COLD_REANALYSIS);

        expect(sentOf(bitrix.item.update)).toMatchObject({
            ...RESETS,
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
            expect(sentOf(bitrix.item.update, call)).toMatchObject(RESETS);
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
