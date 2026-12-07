import { Logger } from '@nestjs/common';
import { callReportSmartUfName } from '../config/call-report-smart.config';
import { buildCallReportSmartFields } from '../services/call-report-smart-fields.builder';
import { CallReportSmartInfo } from '../services/call-report-smart-resolver.service';
import {
    CallReportSmartItemInput,
    CallReportSmartWriteMode,
} from '../services/call-report-smart-writer.types';

/**
 * Специальность «Специалист по закупкам» (07.12.2026): на порталах пункта
 * поля пока нет (ставится отдельно, по слову владельца). Код без пункта не
 * роняет запись и не теряется — пишется «Другой специалист»; пункт есть —
 * его id.
 */
const PORTAL_WITHOUT: CallReportSmartInfo = {
    entityTypeId: 1056,
    typeId: 128,
    ufKeyByCode: {},
    enumItems: {
        SPECIALIST: { accountant: 85, lawyer: 86, other: 89 },
        CALL_TYPE: { cold: 50 },
    },
};

const PORTAL_WITH: CallReportSmartInfo = {
    ...PORTAL_WITHOUT,
    enumItems: {
        ...PORTAL_WITHOUT.enumItems,
        SPECIALIST: { ...PORTAL_WITHOUT.enumItems.SPECIALIST, procurement: 90 },
    },
};

const MODES: readonly CallReportSmartWriteMode[] = ['create', 'update'];

const makeLogger = () => {
    const warn = jest.fn<void, [string]>();
    return { logger: { log: jest.fn(), warn } as unknown as Logger, warn };
};

const KEY = callReportSmartUfName(PORTAL_WITHOUT, 'SPECIALIST');

const fieldsOf = (
    input: Partial<CallReportSmartItemInput>,
    info: CallReportSmartInfo,
    mode: CallReportSmartWriteMode,
    logger: Logger,
): Record<string, unknown> =>
    buildCallReportSmartFields(
        { activityId: '101', transcriptionId: '42', ...input },
        info,
        logger,
        mode,
    ) as Record<string, unknown>;

describe.each(MODES)('карточка: специальность собеседника (%s)', mode => {
    it('procurement на портале без пункта — пишется «Другой специалист»', () => {
        const { logger, warn } = makeLogger();
        const fields = fieldsOf(
            { specialist: 'procurement' },
            PORTAL_WITHOUT,
            mode,
            logger,
        );
        expect(fields[KEY]).toBe(89);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('"procurement"'),
        );
    });

    it('procurement на портале с пунктом — его id', () => {
        const { logger, warn } = makeLogger();
        const fields = fieldsOf(
            { specialist: 'procurement' },
            PORTAL_WITH,
            mode,
            logger,
        );
        expect(fields[KEY]).toBe(90);
        expect(
            warn.mock.calls.some(([line]) => line.includes('SPECIALIST')),
        ).toBe(false);
    });

    it('прежние коды пишутся своими пунктами', () => {
        const { logger } = makeLogger();
        expect(
            fieldsOf({ specialist: 'lawyer' }, PORTAL_WITHOUT, mode, logger)[
                KEY
            ],
        ).toBe(86);
    });

    it('у поля нет и запасного пункта — поле пропускается, запись не падает', () => {
        const { logger, warn } = makeLogger();
        const info: CallReportSmartInfo = {
            ...PORTAL_WITHOUT,
            enumItems: { CALL_TYPE: { cold: 50 } },
        };
        const fields = fieldsOf(
            { specialist: 'procurement', callType: 'cold' },
            info,
            mode,
            logger,
        );
        expect(fields).not.toHaveProperty(KEY);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('пропущено'));
    });

    it('другие списки без запасного кода — прежнее поведение (пропуск)', () => {
        const { logger } = makeLogger();
        const fields = fieldsOf(
            { callType: 'presentation' },
            PORTAL_WITHOUT,
            mode,
            logger,
        );
        expect(fields).not.toHaveProperty(
            callReportSmartUfName(PORTAL_WITHOUT, 'CALL_TYPE'),
        );
    });
});
