import {
    PbxEntityType,
    PortalModel,
} from '@lib/portal-lib/portal/services/portal.model';
import {
    PRESENTATION_SURVEY_CODES,
    PRESENTATION_SURVEY_SUMMARY_CODES,
} from './presentation-survey.codes';
import type { StoredPresentationSurvey } from './presentation-survey.summary';

/** Резолв поля по слепку портала — ровно то, что нужно для чтения. */
export type SurveyFieldReader = Pick<
    PortalModel,
    'getEntityFieldByCode' | 'getFieldBitrixId'
>;

/** Строка Битрикса (лид, сделка, компания) — читается по UF-ключу. */
type Row = object | null | undefined;

/** Уже загруженные строки карточек клиента (запросов здесь нет). */
export interface StoredSurveyRows {
    readonly lead: Row;
    /** Основная сделка: на ней «Хвост» живёт всегда. */
    readonly baseDeal: Row;
    /** Компания: на ней только сводки. */
    readonly company: Row;
}

const SUMMARY_CODES = new Set<string>(
    Object.values(PRESENTATION_SURVEY_SUMMARY_CODES),
);

/** Детальные коды анкеты: всё, кроме сводок. */
const DETAIL_CODES = PRESENTATION_SURVEY_CODES.filter(
    code => !SUMMARY_CODES.has(code),
);

/**
 * Ответы анкеты и сводки, уже лежащие на карточках клиента, — для
 * объединения с ответами отчёта (`withPresentationSurveySummaries`).
 *
 * Порядок источников — как у снимка смарта: ЛИД, затем ОСНОВНАЯ СДЕЛКА;
 * у сводок ещё и КОМПАНИЯ. Первое непустое значение побеждает. Поле не
 * установлено, строки нет или поле в неё не прочитано — источник молча
 * пропускается. Сегодня поток отчёта читает сделки узким select без полей
 * анкеты (см. `buildDealListSelect`), так что на деле источники — лид
 * (`crm.lead.get` отдаёт все поля) и сводки компании.
 */
export function readStoredPresentationSurvey(
    portal: SurveyFieldReader,
    rows: StoredSurveyRows,
): StoredPresentationSurvey {
    const read = (entity: PbxEntityType, row: Row, code: string) => {
        if (!row) return null;
        const field = portal.getEntityFieldByCode(entity, code);
        if (!field) return null;
        const raw = (row as Record<string, unknown>)[
            portal.getFieldBitrixId(field)
        ];
        return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    };
    const fromLeadOrDeal = (code: string) =>
        read('lead', rows.lead, code) ?? read('deal', rows.baseDeal, code);
    const summary = (code: string) =>
        fromLeadOrDeal(code) ?? read('company', rows.company, code);

    const answers = new Map<string, string>();
    for (const code of DETAIL_CODES) {
        const value = fromLeadOrDeal(code);
        if (value) answers.set(code, value);
    }
    return {
        answers,
        xvost: summary(PRESENTATION_SURVEY_SUMMARY_CODES.xvost),
        fiveKSummary: summary(PRESENTATION_SURVEY_SUMMARY_CODES.fiveKSummary),
    };
}
