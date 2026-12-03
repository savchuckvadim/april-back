import { CallReportSmartWriterService } from '../../services/call-report-smart-writer.service';
import { CallReportSmartItemInput } from '../../services/call-report-smart-writer.types';
import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from '../../services/call-report-smart-writer.const';
import {
    CHECKLIST_BOOL_KEYS,
    CHECKLIST_TEXT_KEYS,
    SMART_INFO,
} from './smart-fields.fixture';

/**
 * Общая фикстура спеков писателя карточки разбора при переразборе: Битрикс
 * с найденной (или нет) карточкой, писатель с заглушённым журналом и
 * переразбор холодного звонка, у которого чек-листы сняты правилами.
 */

export const makeBitrix = (existingId: number | null) => ({
    api: { domain: 'test.bitrix24.ru' },
    item: {
        add: jest.fn().mockResolvedValue({ result: { item: { id: 7 } } }),
        list: jest.fn().mockResolvedValue({
            result: { items: existingId ? [{ id: existingId }] : [] },
        }),
        update: jest.fn().mockResolvedValue({ result: {} }),
    },
    timeline: { addTimelineComment: jest.fn().mockResolvedValue({}) },
});

export type FixtureBitrix = ReturnType<typeof makeBitrix>;

/** Писатель с заглушённым журналом; warn и error — шпионы. */
export const writerOf = (bitrix: FixtureBitrix) => {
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
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = jest
        .spyOn(logger, 'error')
        .mockImplementation(() => undefined);
    return { writer, warn, error };
};

/** Поля вызова мока Битрикса: item.update — третий аргумент, item.add — второй. */
export const sentOf = (
    mock: jest.Mock,
    call = 0,
    arg = 2,
): Record<string, unknown> =>
    (mock.mock.calls[call] as unknown[])[arg] as Record<string, unknown>;

export const rowSizeError = (): Error =>
    new Error('Mysql query error: (1118) Row size too large (> 8126)');

/** Переразбор холодного звонка: чек-листы сняты правилом показа. */
export const COLD_REANALYSIS: CallReportSmartItemInput = {
    activityId: '101',
    callType: 'cold',
    summary: 'Холодный звонок, договорились о показе',
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
};

/** Сбросы такого переразбора: все галочки чек-листов — 0. */
export const RESETS: Readonly<Record<string, 0>> = Object.fromEntries(
    CHECKLIST_BOOL_KEYS.map(key => [key, 0] as const),
);

/** Поля разбора не оценённых чек-листов — «Не оценивался». */
export const NOT_ASSESSED_TEXTS: Readonly<Record<string, string>> =
    Object.fromEntries(
        CHECKLIST_TEXT_KEYS.map(
            key =>
                [key, CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT] as const,
        ),
    );
