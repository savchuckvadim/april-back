import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx';
import {
    SURVEY_TEMPLATES,
    SurveyTemplate,
} from './presentation-survey.templates';

/**
 * «ОТЧЁТ О ПРЕЗЕНТАЦИИ» ИЗ ВОСЬМИ ПУНКТОВ — состав опросника менеджера с
 * 02.12.2026, всем порталам, вместо «Хвоста» и «Пяти К».
 *
 * Пункты взяты из запроса клиента (ai/tasks/2026-11-28-presentation-report-
 * 8-points.md) и легли в поля так: шесть — в ПРЕЖНИЕ поля под те же смыслы
 * (блок «Конкурент» и пять блоков «Хвоста»), два — в новые
 * (`op_pres_interlocutor_post`, `op_pres_company_plan`). Старые поля 5К
 * «Клиент», «Компания», «Коллеги», «Критерии выбора» форма больше не
 * спрашивает, но бэк их по-прежнему принимает: их шлют старые сборки фрейма.
 *
 * Тексты здесь — ТОЛЬКО для менеджера (форма, подсказка поля, сводка).
 * Задание модели собирается из прежнего, замороженного состава
 * (`presentation-survey.templates.ts`) и этой правкой не меняется.
 *
 * Файл зеркалится в `@workspace/event-sales-flow` (правка — сначала здесь).
 */

/**
 * Пункт 3 «Желание работать с Гарантом»: в форме — переключатель
 * «хочу / не хочу» и причина, в поле — один текст с префиксом выбора.
 * Префикс и вопрос причины — ОДНИ на фронт и бэк: по ним поле читается
 * обратно (`parseDesireAnswer`), и разъехавшаяся копия молча превратила бы
 * выбор менеджера в «непонятно».
 */
export const PRESENTATION_DESIRE_CHOICES = [
    { code: 'want', label: 'Хочу', reason: 'что понравилось' },
    { code: 'not_want', label: 'Не хочу', reason: 'чего не хватило' },
] as const;

export type PresentationDesireChoice =
    (typeof PRESENTATION_DESIRE_CHOICES)[number]['code'];

type DesireChoiceDef = (typeof PRESENTATION_DESIRE_CHOICES)[number];

/** «Хочу — что понравилось»: строка вопроса и префикс ответа одновременно. */
const desireQuestion = (choice: DesireChoiceDef): string =>
    `${choice.label} — ${choice.reason}`;

/** Восемь пунктов отчёта В ПОРЯДКЕ показа менеджеру. */
export const PRESENTATION_REPORT_TEMPLATES: readonly SurveyTemplate[] = [
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_pres_interlocutor_post,
        title: 'ДОЛЖНОСТЬ СОБЕСЕДНИКА',
        questions: ['Должность человека, с которым проводили презентацию'],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_5k_competitor,
        title: 'С КАКОЙ СИСТЕМОЙ РАБОТАЕТ',
        questions: [
            'С какой системой работает сейчас',
            'До какого срока действует договор с другой СПС',
            'Сколько платят',
        ],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_xvost_desire,
        title: 'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ',
        questions: PRESENTATION_DESIRE_CHOICES.map(desireQuestion),
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_xvost_offered,
        title: 'КОМПЛЕКТ И ЦЕНА',
        questions: ['Какой комплект предложили', 'По какой цене'],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_xvost_price_reaction,
        title: 'РЕАКЦИЯ НА ЦЕНУ',
        questions: ['Реакция клиента на цену'],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_xvost_decision_process,
        title: 'КТО И КАК ПРИНИМАЕТ РЕШЕНИЕ',
        questions: [
            'Кто принимает решение о покупке или выборе СПС',
            'Как принимается решение',
        ],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_xvost_decision_way,
        title: 'О ЧЁМ ДОГОВОРИЛИСЬ',
        questions: ['О чём договорились'],
    },
    {
        code: PBX_SALES_EVENT_FIELD_CODES.op_pres_company_plan,
        title: 'ПЛАНЫ ПО КОМПАНИИ',
        questions: ['Что планирую делать с этой компанией дальше'],
    },
];

/** Коды восьми пунктов в порядке отчёта. */
export const PRESENTATION_REPORT_CODES: readonly string[] =
    PRESENTATION_REPORT_TEMPLATES.map(template => template.code);

/**
 * ВСЕ шаблоны, которыми поле могло открыться у менеджера: сначала отчёт
 * из восьми пунктов, затем прежний состав. Пусто — код не из опросника.
 *
 * Нужны оба: старые сборки фрейма и незавершённые отчёты в очередях
 * присылают поле с прежним шаблоном, новые — с новым, и «нетронутым»
 * (не пишется, чтобы не затереть чужой ответ) обязано считаться и то и
 * другое.
 */
export const surveyTemplatesByCode = (
    code: string,
): readonly SurveyTemplate[] =>
    [...PRESENTATION_REPORT_TEMPLATES, ...SURVEY_TEMPLATES].filter(
        template => template.code === code,
    );

/** Разделитель между префиксом и причиной: «—», «:», «-», «.». */
const SEPARATOR = /^\s*[-–—:;,.]+\s*/u;

/**
 * Начинается ли текст с префикса ЦЕЛЫМ словом и без учёта регистра:
 * «хочу» — да, «Хочу:» — да, «Хочушки» — нет.
 */
const startsWithWord = (text: string, prefix: string): boolean => {
    if (!text.toLowerCase().startsWith(prefix.toLowerCase())) return false;
    const next = text.charAt(prefix.length);
    return next === '' || !/[\p{L}\p{N}]/u.test(next);
};

const desireChoiceByCode = (code: PresentationDesireChoice): DesireChoiceDef =>
    PRESENTATION_DESIRE_CHOICES.find(def => def.code === code) ??
    PRESENTATION_DESIRE_CHOICES[0];

/**
 * Значение поля «Желание»: «Хочу — что понравилось: таблицы». Причину не
 * написали — в поле только выбор («Хочу»): он и есть ответ.
 */
export const buildDesireAnswer = (
    choice: PresentationDesireChoice,
    reason: string,
): string => {
    const def = desireChoiceByCode(choice);
    const text = reason.trim();
    return text ? `${desireQuestion(def)}: ${text}` : def.label;
};

/** Разобранное поле «Желание»: выбор и причина. */
export interface PresentationDesireAnswer {
    readonly choice: PresentationDesireChoice;
    readonly reason: string;
}

/**
 * Обратный разбор поля «Желание» — для повторного открытия формы.
 *
 * `null` — в поле текст без префикса выбора (ответ прежнего состава или
 * свободный текст): переключатель тогда не выставляется, а текст остаётся
 * причиной как есть — решать за менеджера «хочет или нет» разбор не вправе.
 */
export const parseDesireAnswer = (
    value: string | null | undefined,
): PresentationDesireAnswer | null => {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    for (const def of PRESENTATION_DESIRE_CHOICES) {
        const head = [desireQuestion(def), def.label].find(prefix =>
            startsWithWord(text, prefix),
        );
        if (head === undefined) continue;
        return {
            choice: def.code,
            reason: text.slice(head.length).replace(SEPARATOR, '').trim(),
        };
    }
    return null;
};
