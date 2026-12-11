/**
 * ПРАВИЛА РАЗБОРА ПОРТАЛА (02.12.2026): включаемые на портале поправки
 * разбора звонка поверх общей базовой оценки — блок в задании модели и
 * страховка кодом после неё. Базовая оценка одна на все порталы; правило,
 * которое сдвигает оценки, владелец включает порталу сам. Пока у портала
 * правил нет, задание модели и разбор побайтно прежние.
 *
 * Перечень фиксирован: код правила — значение настройки `analysisRules`
 * (JSON-колонка настроек AI портала), его метка — запись в версиях разбора
 * `versions.rules` («cold-demo@1»; номер версии правила — в контракте
 * правила, apps/event-sales). В метке нет даты: ряд оценок она не рвёт, но
 * разборы с правилами и без них отличаются по версиям.
 */

/** Коды правил разбора в порядке перечня — в этом порядке они идут в метку версий. */
export const PORTAL_ANALYSIS_RULE_CODES = [
    'cold_demo',
    'connection_lost',
    'agreed_step',
    'cold_single',
    'no_question_norm',
    'client_story',
] as const;
export type PortalAnalysisRuleCode =
    (typeof PORTAL_ANALYSIS_RULE_CODES)[number];

/** Коды правил по имени — для кода, который проверяет конкретное правило. */
export const PORTAL_ANALYSIS_RULE = {
    coldDemo: 'cold_demo',
    connectionLost: 'connection_lost',
    agreedStep: 'agreed_step',
    coldSingle: 'cold_single',
    noQuestionNorm: 'no_question_norm',
    clientStory: 'client_story',
} as const satisfies Readonly<Record<string, PortalAnalysisRuleCode>>;

/** Подписи правил для админки и путеводителя. */
export const PORTAL_ANALYSIS_RULE_TITLES: Readonly<
    Record<PortalAnalysisRuleCode, string>
> = {
    cold_demo:
        'Холодный звонок и звонок под презентацию: цель — назначить показ; потребности не оцениваются',
    connection_lost:
        'Обрыв связи: пункты «Хвоста» и 5К, не выполненные к моменту обрыва, не оцениваются',
    agreed_step:
        'Итоги разговора: шаг — только обоюдная договорённость; показ назначен, когда названы день и время совместного просмотра; „что предложили“ — комплект и цена',
    cold_single:
        'Один холодный звонок: тип „Звонок (цель — презентация)“ не используется, такие звонки считаются холодными; название типа — „Холодный звонок“',
    no_question_norm:
        'Норма числа вопросов менеджера не применяется: оценивается, что выяснено и что осталось выяснить',
    client_story:
        'Контекст работы с клиентом: запись менеджера о звонке, хронология по связке сделок и прошлые звонки связки — в определении типа и в разборе',
};

/**
 * Имя правила в метке версий разбора (`versions.rules` = «имя@версия,…»):
 * латиница и дефис, без даты — `versionSeriesDate` приняла бы дату за
 * границу ряда оценок.
 */
export const PORTAL_ANALYSIS_RULE_TAGS: Readonly<
    Record<PortalAnalysisRuleCode, string>
> = {
    cold_demo: 'cold-demo',
    connection_lost: 'connection-lost',
    agreed_step: 'agreed-step',
    cold_single: 'cold-single',
    no_question_norm: 'no-question-norm',
    client_story: 'client-story',
};

/** Разделитель правил в метке версий и имени с версией внутри правила. */
const TAG_SEPARATOR = ',';
const VERSION_SEPARATOR = '@';

export const isPortalAnalysisRuleCode = (
    value: unknown,
): value is PortalAnalysisRuleCode =>
    typeof value === 'string' &&
    (PORTAL_ANALYSIS_RULE_CODES as readonly string[]).includes(value);

/**
 * Набор правил из JSON настроек или из запроса: только известные коды, без
 * повторов, в порядке перечня. Не список или пусто — null («правил нет»).
 */
export function toAnalysisRules(
    value: unknown,
): PortalAnalysisRuleCode[] | null {
    if (!Array.isArray(value)) return null;
    const given: readonly unknown[] = value;
    const codes = PORTAL_ANALYSIS_RULE_CODES.filter(code =>
        given.includes(code),
    );
    return codes.length ? codes : null;
}

/**
 * Включено ли правило в разборе с меткой версий `rulesTag` («cold-demo@1,…»):
 * сравниваются имена, версия правила не важна. Нет метки — правил не было.
 */
export function hasAnalysisRule(
    rulesTag: string | null | undefined,
    code: PortalAnalysisRuleCode,
): boolean {
    if (!rulesTag) return false;
    const name = PORTAL_ANALYSIS_RULE_TAGS[code];
    return rulesTag
        .split(TAG_SEPARATOR)
        .some(part => part.trim().split(VERSION_SEPARATOR)[0] === name);
}

/**
 * Метка набора правил для версий разбора: «имя@версия» через запятую в
 * порядке перечня; версия каждого правила — `versionOf`. Пусто — null:
 * ключа `rules` в версиях нет вовсе.
 */
export function analysisRulesTagOf(
    rules: readonly PortalAnalysisRuleCode[] | null | undefined,
    versionOf: (code: PortalAnalysisRuleCode) => number,
): string | null {
    const enabled = PORTAL_ANALYSIS_RULE_CODES.filter(code =>
        (rules ?? []).includes(code),
    );
    if (enabled.length === 0) return null;
    return enabled
        .map(
            code =>
                `${PORTAL_ANALYSIS_RULE_TAGS[code]}${VERSION_SEPARATOR}${versionOf(code)}`,
        )
        .join(TAG_SEPARATOR);
}

/** Часть метки правил: имя правила и номер его версии. */
const TAG_PART = /^([a-z][a-z-]*)@(\d+)$/;

/** Разобранная метка правил: известные правила и части, которые не узнаны. */
export interface ParsedAnalysisRulesTag {
    codes: PortalAnalysisRuleCode[];
    unknown: string[];
}

/**
 * Разбор метки правил «имя@версия,…» (например, присланной внешним
 * агентом): правила перечня по имени — в `codes` (порядок перечня, без
 * повторов), всё остальное (чужое имя, нет версии, мусор) — в `unknown`.
 */
export function parseAnalysisRulesTag(
    rulesTag: string | null | undefined,
): ParsedAnalysisRulesTag {
    const codes: PortalAnalysisRuleCode[] = [];
    const unknown: string[] = [];
    for (const part of (rulesTag ?? '').split(TAG_SEPARATOR)) {
        const trimmed = part.trim();
        if (trimmed === '') continue;
        const name = TAG_PART.exec(trimmed)?.[1];
        const code = PORTAL_ANALYSIS_RULE_CODES.find(
            item => PORTAL_ANALYSIS_RULE_TAGS[item] === name,
        );
        if (code === undefined) unknown.push(trimmed);
        else if (!codes.includes(code)) codes.push(code);
    }
    return {
        codes: PORTAL_ANALYSIS_RULE_CODES.filter(code => codes.includes(code)),
        unknown,
    };
}

/**
 * Одна ли метка правил у двух разборов (или у сохранённых проходов и
 * текущего прогона): нет метки и пустая метка — одно и то же «без правил».
 */
export const sameAnalysisRulesTag = (
    left: string | null | undefined,
    right: string | null | undefined,
): boolean => (left || null) === (right || null);
