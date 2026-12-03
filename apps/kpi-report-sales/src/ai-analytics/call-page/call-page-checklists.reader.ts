/**
 * Чек-листы «Хвост» и 5К из `ais.user_result` для страницы звонка: итог,
 * текст разбора, ответы по пунктам и места пунктов в разговоре. Нагрузка —
 * произвольный JSON: поле не того типа читается как отсутствующее. Чистые
 * функции.
 */
import {
    asBoolean,
    asRecord,
} from '@lib/call-lib/call-report-analytics/lib/json-value.util';
import { callTypeHasChecklists } from '@lib/call-lib/call-report/analysis-display';
import {
    FIVE_K_ITEM_KEYS,
    HVOST_STEP_KEYS,
    normalizeFiveKAnalysisText,
    normalizeHvostAnalysisText,
} from '@lib/call-lib/call-report/checklist-text';
import { readChecklistPlaces, readText } from './call-page-evidence.reader';
import type {
    CallPageAnalysisView,
    CallPageChecklistMarksView,
} from './call-page.types';

export type CallPageChecklists = Pick<
    CallPageAnalysisView,
    | 'hvostDone'
    | 'hvostAnalysis'
    | 'hvostSteps'
    | 'fiveKDone'
    | 'fiveKAnalysis'
    | 'fiveKItems'
    | 'hvostEvidence'
    | 'fiveKEvidence'
>;

const noChecklists = (): CallPageChecklists => ({
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
    hvostEvidence: [],
    fiveKEvidence: [],
});

/**
 * Ответы по пунктам (hvostSteps / fiveKItems): только известные ключи и
 * только true / false / null, иное значение — ответа нет. Ни одного
 * true / false — null: ответов по пунктам нет (прежний разбор или прежний
 * набор ключей), окраска — по тексту разбора. Тот же признак «чек-лист
 * заполнен», что у пересчёта итога при приёме разбора (enforceConsistency).
 */
export function readChecklistMarks(
    value: unknown,
    keys: readonly string[],
): CallPageChecklistMarksView | null {
    const record = asRecord(value);
    if (record === null) return null;
    const marks: Record<string, boolean | null> = {};
    for (const key of keys) {
        const mark = record[key];
        if (typeof mark === 'boolean' || mark === null) marks[key] = mark;
    }
    return Object.values(marks).some(mark => mark !== null) ? marks : null;
}

/**
 * Чек-листы «Хвост» и 5К — только у презентации (решение владельца
 * 18.11.2026); у других типов, в том числе в старых разборах, строк нет.
 */
export function readCallPageChecklists(
    source: Record<string, unknown>,
): CallPageChecklists {
    if (!callTypeHasChecklists(source.callType)) return noChecklists();
    return {
        hvostDone: asBoolean(source.hvostDone),
        // Старые разборы бывают с записью словаря вместо строк — читаемыми
        // строками по блокам анкеты (17.11.2026).
        hvostAnalysis: readText(
            normalizeHvostAnalysisText(source.hvostAnalysis),
        ),
        hvostSteps: readChecklistMarks(source.hvostSteps, HVOST_STEP_KEYS),
        fiveKDone: asBoolean(source.fiveKDone),
        fiveKAnalysis: readText(
            normalizeFiveKAnalysisText(source.fiveKAnalysis),
        ),
        fiveKItems: readChecklistMarks(source.fiveKItems, FIVE_K_ITEM_KEYS),
        // Места пунктов в разговоре (focus-v3.4); прежний разбор — пусто.
        hvostEvidence: readChecklistPlaces(source.hvostEvidence),
        fiveKEvidence: readChecklistPlaces(source.fiveKEvidence),
    };
}
