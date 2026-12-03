import type {
    CallReportSmartFiveKItems,
    CallReportSmartHvostSteps,
} from './call-report-smart-writer.types';

/**
 * Общие пороги и наборы кодов записи смарта «AI-анализ звонков» — вынесены
 * из writer'а: их делят сборка полей, деградация и таймлайн выброшенного.
 */

/** Пункты «Хвоста» во входе писателя → коды boolean-полей карточки. */
export const CALL_REPORT_SMART_HVOST_STEP_CODES = {
    desire: 'HVOST_DESIRE',
    offered: 'HVOST_OFFERED',
    priceReaction: 'HVOST_PRICE_REACTION',
    decisionProcess: 'HVOST_DECISION_PROCESS',
    decisionWay: 'HVOST_DECISION_WAY',
} as const satisfies Record<keyof CallReportSmartHvostSteps, string>;

/** Пункты «5К» во входе писателя → коды boolean-полей карточки. */
export const CALL_REPORT_SMART_FIVE_K_ITEM_CODES = {
    client: 'FIVE_K_CLIENT',
    company: 'FIVE_K_COMPANY',
    colleagues: 'FIVE_K_COLLEAGUES',
    competitor: 'FIVE_K_COMPETITOR',
    criteria: 'FIVE_K_CRITERIA',
} as const satisfies Record<keyof CallReportSmartFiveKItems, string>;

/**
 * Текст поля разбора чек-листа («Хвост», 5К), когда чек-лист не
 * оценивался: не презентация, обрыв связи, модель не оценила (решение
 * владельца 03.12.2026). Галочки пунктов у такого чек-листа — «Нет»:
 * состояния «не задано» у boolean-поля нет.
 */
export const CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT = 'Не оценивался';

/** Байтовый порог «длинного» поля: длиннее — платит 768-байт префикс. */
export const CALL_REPORT_SMART_LONG_FIELD_BYTES = 700;

/**
 * Сколько байт строки элемента отдаём под ВСЕ тексты разом.
 * InnoDB даёт ~8126 байт на строку; часть съедают числа, enum'ы,
 * связи и служебные колонки — под тексты остаётся ~6.5к с запасом.
 */
export const CALL_REPORT_SMART_ROW_TEXT_BUDGET_BYTES = 6500;

/**
 * Коды текстовых полей, которые важнее всего оставить В ПОЛЯХ элемента
 * (для фильтров/списков); остальные длинные тексты при деградации
 * уезжают полным текстом в таймлайн.
 */
export const CALL_REPORT_SMART_PRIORITY_TEXT_CODES = [
    'SUMMARY',
    'SCORE_EXPLANATION',
    'RECOMMENDATIONS',
    'EMPLOYEE_RECOMMENDATIONS',
    'NEEDS',
    'PRODUCTS_OFFERED',
    'OBJECTIONS',
    'NEXT_STEP',
] as const;

/** Слоты полей TRANSCRIPT_N, по которым раскладывается транскрипт (= CALL_REPORT_TRANSCRIPT_PARTS). */
export const CALL_REPORT_SMART_TRANSCRIPT_SLOTS = [1, 2] as const;

/** Размер части коммента таймлайна для длинных текстов (лимиты таймлайна). */
export const CALL_REPORT_SMART_COMMENT_PART_SIZE = 8000;

/**
 * Порядок выброшенных полей в таймлайне (порядок владельца 10.08.2026:
 * резюме → рекомендации → остальное; поля GigaChat убраны 03.11.2026).
 */
export const CALL_REPORT_SMART_OVERFLOW_ORDER_CODES = [
    'SUMMARY',
    'SCORE_EXPLANATION',
    'RECOMMENDATIONS',
    'EMPLOYEE_RECOMMENDATIONS',
    'SPEECH_ANALYSIS',
] as const;
