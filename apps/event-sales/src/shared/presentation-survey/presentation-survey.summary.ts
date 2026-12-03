import { PRESENTATION_REPORT_TEMPLATES } from './presentation-survey.report';
import {
    joinSummaryBlocks,
    mergeSummaryBlocks,
    summaryBlocks,
} from './presentation-survey.summary-blocks';
import {
    FIVE_K_TEMPLATES,
    SurveyTemplate,
} from './presentation-survey.templates';
import {
    cleanSurveyValue,
    PresentationSurveyValues,
} from './presentation-survey.values';

/**
 * СВОДКИ анкеты («Хвост» `op_presentation_xvost`, «Пять К»
 * `op_presentation_5k`) — когда фрейм их не прислал.
 *
 * Сводки читает больше мест, чем детальные поля: компания (детальных на
 * ней нет вовсе), смарт ЗПР (только сводки), лента `pres_comments`
 * («Презентация состоялась — Хвост: …»), сверка аудита. Сегодняшний фрейм
 * собирает сводки сам и шлёт их всегда, когда есть ответы.
 *
 * Правило:
 *  - присланная НЕПУСТАЯ сводка побеждает всегда. «Не прислано» — это
 *    отсутствие ключа, `null`, пустая строка и одни пробелы: ни одно из
 *    них ничего не затирает, а включает сборку по правилам ниже;
 *  - «Хвост» собирается, только если в блоке `talk` есть ответы, из
 *    восьми пунктов отчёта (включая «С какой системой работает» из
 *    `fiveK`); «Пять К» — только если есть ответы «5К», из блоков «5К»;
 *  - ответы отчёта ОБЪЕДИНЯЮТСЯ с уже сохранёнными на карточке: ответ
 *    этого отчёта побеждает по своему коду, пропущенные пункты берутся из
 *    сохранённых. Иначе повторный отчёт с пропуском необязательных
 *    пунктов перезаписал бы сводку на лиде, сделках, компании, контакте,
 *    заявке и в смартах неполной;
 *  - сохранённых детальных ответов нет, а прежняя сводка есть — она не
 *    заменяется более короткой: блок того же пункта заменяется на месте,
 *    новые дописываются в конец.
 *
 * Формат — как у сводок фрейма: строка на блок, «ЗАГОЛОВОК: ответ».
 */

/** Ответы и сводки, уже лежащие на карточках клиента. */
export interface StoredPresentationSurvey {
    /** Детальные ответы по коду поля реестра (непустые). */
    readonly answers: ReadonlyMap<string, string>;
    /** Прежняя сводка «Хвоста»; нет — `null`. */
    readonly xvost: string | null;
    /** Прежняя сводка «Пять К»; нет — `null`. */
    readonly fiveKSummary: string | null;
}

/** Карточки пусты (или читать их нечем). */
export const EMPTY_STORED_PRESENTATION_SURVEY: StoredPresentationSurvey = {
    answers: new Map<string, string>(),
    xvost: null,
    fiveKSummary: null,
};

/** Сводка «Хвоста» — восемь пунктов отчёта; ответов нет — `null`. */
export function buildPresentationReportSummary(
    answers: ReadonlyMap<string, string>,
): string | null {
    return buildBlocksSummary(PRESENTATION_REPORT_TEMPLATES, answers);
}

/** Сводка «Пять К» — блоки прежнего состава «5К»; ответов нет — `null`. */
export function buildPresentationFiveKSummary(
    answers: ReadonlyMap<string, string>,
): string | null {
    return buildBlocksSummary(FIVE_K_TEMPLATES, answers);
}

/**
 * Анкета с дособранными сводками — по правилу из шапки файла.
 *
 * Сохранённое читается ЛЕНИВО (`loadStored`) и только когда сводку
 * действительно собирать: старый фрейм присылает обе сводки, и для него
 * карточки не читаются вовсе.
 *
 * Применяется на пути ОТЧЁТА (`EventReportContext.presentationSurvey`), а
 * не в общей нормализации: легаси-ручка `/presentation-survey` обслуживает
 * старый React-фронт, восьми пунктов не знающий, и её поведение остаётся
 * прежним до последнего поля.
 */
export function withPresentationSurveySummaries(
    values: PresentationSurveyValues,
    loadStored: () => StoredPresentationSurvey = () =>
        EMPTY_STORED_PRESENTATION_SURVEY,
): PresentationSurveyValues {
    const needXvost = !values.xvost && values.talk.size > 0;
    const needFiveK = !values.fiveKSummary && values.fiveK.size > 0;
    if (!needXvost && !needFiveK) return values;

    const stored = loadStored();
    const payload = new Map<string, string>([...values.fiveK, ...values.talk]);
    return {
        ...values,
        xvost: needXvost
            ? composeSummary(
                  PRESENTATION_REPORT_TEMPLATES,
                  payload,
                  stored.answers,
                  stored.xvost,
              )
            : values.xvost,
        fiveKSummary: needFiveK
            ? composeSummary(
                  FIVE_K_TEMPLATES,
                  values.fiveK,
                  stored.answers,
                  stored.fiveKSummary,
              )
            : values.fiveKSummary,
    };
}

/**
 * Одна сводка: ответы отчёта поверх сохранённых ответов; если сохранённых
 * по этим пунктам нет — поверх прежней сводки по блокам.
 */
function composeSummary(
    templates: readonly SurveyTemplate[],
    payload: ReadonlyMap<string, string>,
    storedAnswers: ReadonlyMap<string, string>,
    storedSummary: string | null,
): string | null {
    const hasStoredAnswers = templates.some(template =>
        storedAnswers.has(template.code),
    );
    if (hasStoredAnswers || !storedSummary) {
        const merged = new Map<string, string>(storedAnswers);
        for (const [code, value] of payload) merged.set(code, value);
        return buildBlocksSummary(templates, merged);
    }
    return cleanSurveyValue(
        mergeSummaryBlocks(storedSummary, summaryBlocks(templates, payload)),
    );
}

/**
 * «ЗАГОЛОВОК: ответ» построчно в порядке блоков; пустые ответы
 * пропускаются. Длина — по общему лимиту ответа анкеты: сводка едет тем же
 * полем и той же batch-командой, что и прочие ответы.
 */
function buildBlocksSummary(
    templates: readonly SurveyTemplate[],
    answers: ReadonlyMap<string, string>,
): string | null {
    const blocks = summaryBlocks(templates, answers);
    return blocks.length ? cleanSurveyValue(joinSummaryBlocks(blocks)) : null;
}
