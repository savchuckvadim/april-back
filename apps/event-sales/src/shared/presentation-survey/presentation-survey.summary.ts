import { PRESENTATION_REPORT_TEMPLATES } from './presentation-survey.report';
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
 * собирает сводки сам и шлёт их в payload; отчёт из восьми пунктов этого
 * делать не обязан — и тогда читатели остались бы с пустым текстом или,
 * хуже, со сводкой ПРОШЛОЙ презентации.
 *
 * Правило — минимальное и консервативное:
 *  - присланная сводка побеждает всегда (старые сборки не замечают
 *    разницы — сводки они шлют всегда, когда есть ответы);
 *  - «Хвост» собирается, только если в блоке `talk` есть ответы, и
 *    содержит ВСЕ восемь пунктов отчёта по порядку (включая «С какой
 *    системой работает», который едет в `fiveK`);
 *  - «Пять К» собирается, только если есть ответы «5К»: блок «Конкурент»
 *    и прежние блоки, если их прислала старая сборка.
 *
 * Формат — как у сводок фрейма: строка на блок, «ЗАГОЛОВОК: ответ».
 */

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
 * Применяется на пути ОТЧЁТА (`EventReportContext.presentationSurvey`), а
 * не в общей нормализации: легаси-ручка `/presentation-survey` обслуживает
 * старый React-фронт, восьми пунктов не знающий, и её поведение остаётся
 * прежним до последнего поля.
 */
export function withPresentationSurveySummaries(
    values: PresentationSurveyValues,
): PresentationSurveyValues {
    const answers = new Map<string, string>([...values.fiveK, ...values.talk]);
    const xvost =
        values.xvost ??
        (values.talk.size ? buildPresentationReportSummary(answers) : null);
    const fiveKSummary =
        values.fiveKSummary ??
        (values.fiveK.size
            ? buildPresentationFiveKSummary(values.fiveK)
            : null);
    if (xvost === values.xvost && fiveKSummary === values.fiveKSummary) {
        return values;
    }
    return { ...values, xvost, fiveKSummary };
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
    const lines: string[] = [];
    for (const template of templates) {
        const value = answers.get(template.code)?.trim();
        if (value) lines.push(`${template.title}: ${value}`);
    }
    return lines.length ? cleanSurveyValue(lines.join('\n')) : null;
}
