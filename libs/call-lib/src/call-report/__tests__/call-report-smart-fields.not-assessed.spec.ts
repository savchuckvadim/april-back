import { Logger } from '@nestjs/common';
import { buildCallReportSmartRequest } from '../services/call-report-smart-fields.builder';
import { checklistAnalysisText } from '../services/call-report-smart-nullable-fields';
import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from '../services/call-report-smart-writer.const';
import { CallReportSmartItemInput } from '../services/call-report-smart-writer.types';
import {
    CHECKLIST_BOOL_KEYS,
    CHECKLIST_TEXT_KEYS,
    fieldsOf,
    SMART_INFO,
} from './fixtures/smart-fields.fixture';

/**
 * «Не оценивался» в полях разбора чек-листов (решение владельца
 * 03.12.2026): чек-лист не оценивался (итог null, ответов по пунктам нет)
 * и текста модели нет — в HVOST_ANALYSIS / FIVE_K_ANALYSIS пишется «Не
 * оценивался», одинаково в новой и переразобранной карточке; галочки —
 * «Нет». Текст модели не заменяется.
 */
const NOT_ASSESSED = CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT;

/** Чек-листы сняты правилом показа: итоги, пункты и тексты — null. */
const CHECKLISTS_OFF: Partial<CallReportSmartItemInput> = {
    callType: 'cold',
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
};

describe('checklistAnalysisText', () => {
    it('итог null, ответов нет, текста нет — «Не оценивался»', () => {
        expect(checklistAnalysisText(null, null, null)).toBe(NOT_ASSESSED);
        expect(checklistAnalysisText(null, undefined, undefined)).toBe(
            NOT_ASSESSED,
        );
        expect(
            checklistAnalysisText(null, { desire: null, offered: null }, ''),
        ).toBe(NOT_ASSESSED);
    });

    it('текст модели остаётся, даже если итог null', () => {
        expect(checklistAnalysisText(null, null, 'Связь прервалась')).toBe(
            'Связь прервалась',
        );
    });

    it('итог есть или по пунктам есть ответ — как во входе', () => {
        expect(checklistAnalysisText(false, null, null)).toBeNull();
        expect(checklistAnalysisText(null, { offered: true }, null)).toBeNull();
    });

    it('итога во входе нет (дописывающий проход) — текст не подставляется', () => {
        expect(checklistAnalysisText(undefined, undefined, undefined)).toBe(
            undefined,
        );
    });
});

describe('поля карточки: чек-лист не оценивался', () => {
    it('новая карточка: «Не оценивался» в обоих полях разбора, галочки не пишутся (читаются «Нет»)', () => {
        const fields = fieldsOf(CHECKLISTS_OFF, 'create');
        CHECKLIST_TEXT_KEYS.forEach(key =>
            expect(fields[key]).toBe(NOT_ASSESSED),
        );
        CHECKLIST_BOOL_KEYS.forEach(key =>
            expect(fields).not.toHaveProperty(key),
        );
    });

    it('существующая карточка: «Не оценивался» в полях разбора, галочки — 0', () => {
        const fields = fieldsOf(CHECKLISTS_OFF, 'update');
        CHECKLIST_TEXT_KEYS.forEach(key =>
            expect(fields[key]).toBe(NOT_ASSESSED),
        );
        CHECKLIST_BOOL_KEYS.forEach(key => expect(fields[key]).toBe(0));
    });

    it('«Не оценивался» — значение, а не сброс: повтор без сбросов его не убирает', () => {
        const request = buildCallReportSmartRequest(
            { activityId: '101', ...CHECKLISTS_OFF },
            SMART_INFO,
            { log: jest.fn(), warn: jest.fn() } as unknown as Logger,
            'update',
        );
        expect([...request.resetKeys].sort()).toEqual(
            [...CHECKLIST_BOOL_KEYS].sort(),
        );
    });

    it('модель прислала текст при итоге null — пишется текст модели', () => {
        const fields = fieldsOf(
            {
                hvostDone: null,
                hvostSteps: { desire: null, offered: true },
                hvostAnalysis: 'ИТОГ: не оценён — связь прервалась',
            },
            'update',
        );
        expect(fields.ufCrm128HvostAnalysis).toBe(
            'ИТОГ: не оценён — связь прервалась',
        );
        expect(fields.ufCrm128HvostDone).toBe(0);
        expect(fields.ufCrm128HvostOffered).toBe(1);
    });

    it('презентация с оценкой — значения модели как раньше', () => {
        const fields = fieldsOf(
            {
                callType: 'presentation',
                hvostDone: true,
                hvostAnalysis: 'ЖЕЛАНИЕ — ✓',
                hvostSteps: { desire: true },
                fiveKDone: false,
                fiveKAnalysis: 'КЛИЕНТ — ✗',
                fiveKItems: { client: false },
            },
            'update',
        );
        expect(fields).toMatchObject({
            ufCrm128HvostDone: 1,
            ufCrm128HvostAnalysis: 'ЖЕЛАНИЕ — ✓',
            ufCrm128HvostDesire: 1,
            ufCrm128FiveKDone: 0,
            ufCrm128FiveKAnalysis: 'КЛИЕНТ — ✗',
            ufCrm128FiveKClient: 0,
        });
    });
});
