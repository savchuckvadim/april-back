import {
    makeDeepService,
    makeFocusService,
    POLYANSKY_RESOLVED,
    promptFingerprint,
    RULES_DOMAIN,
    type CapturedLlmCall,
} from './analysis-rules.fixture';

/**
 * Сценарии сборки заданий модели для отпечатков «без правил задание
 * прежнее»: фокус-разбор (четыре прохода и синтез, с методикой — и проход
 * методики), отдельный проход методики (проверка черновика), цельный
 * разбор. Настройки портала — как их отдаёт resolve, поверх — `extra`.
 */

export const PROMPT_SCENARIO_NAMES = [
    'focus:cold',
    'focus:call',
    'focus:presentation',
    'focus:cold+methodology',
    'focus:call+methodology',
    'focus:presentation+check',
    'focus:cold+normal',
    'methodologyPass:cold',
    'deep:cold',
    'deep:call',
    'deep:presentation',
] as const;
export type PromptScenarioName = (typeof PROMPT_SCENARIO_NAMES)[number];

const TRANSCRIPT = '[00:00] Менеджер: Здравствуйте!\n[00:05] Клиент: Слушаю.';
const PASSPORT = 'ПАСПОРТ ЗВОНКА: сделка «ОП Основная».';

/** Типы звонков, на которые действует правило холодного звонка. */
export const COLD_DEMO_SCENARIOS: readonly PromptScenarioName[] = [
    'focus:cold',
    'focus:call',
    'focus:cold+methodology',
    'focus:call+methodology',
    'focus:cold+normal',
    'methodologyPass:cold',
    'deep:cold',
    'deep:call',
];

/** Звонки с чек-листами «Хвост» и 5К — тип правила обрыва связи. */
export const CHECKLIST_SCENARIOS: readonly PromptScenarioName[] = [
    'focus:presentation',
    'focus:presentation+check',
    'deep:presentation',
];

/**
 * Правило «итоги — договорённость» действует на холодный, звонок под
 * презентацию и презентацию — на все сценарии.
 */
export const AGREED_STEP_SCENARIOS: readonly PromptScenarioName[] =
    PROMPT_SCENARIO_NAMES;

/**
 * Правило «контекст работы с клиентом» действует на все типы, кроме
 * нерелевантного, — на все сценарии, те же, что «итоги — договорённость».
 */
export const CLIENT_STORY_SCENARIOS: readonly PromptScenarioName[] =
    PROMPT_SCENARIO_NAMES;

/** Обращения к модели в сценарии `name` при настройках портала `extra`. */
export async function scenarioCalls(
    name: PromptScenarioName,
    extra: Record<string, unknown>,
): Promise<CapturedLlmCall[]> {
    const [kind, rest] = name.split(':');
    const [callType, variant] = rest.split('+');
    const settings = {
        presentationStrictness: variant === 'normal' ? 'normal' : 'strict',
        ...extra,
    };
    if (kind === 'deep') {
        const { service, calls } = makeDeepService(settings);
        await service.run(RULES_DOMAIN, TRANSCRIPT, callType, PASSPORT);
        return calls;
    }
    const { service, calls } = makeFocusService(settings, {
        methodology:
            variant === 'methodology' || kind === 'methodologyPass'
                ? POLYANSKY_RESOLVED
                : null,
        withCheckPresentation: variant === 'check',
    });
    if (kind === 'methodologyPass') {
        await service.runMethodologyPass(
            RULES_DOMAIN,
            TRANSCRIPT,
            callType,
            POLYANSKY_RESOLVED,
            PASSPORT,
        );
        return calls;
    }
    await service.run(RULES_DOMAIN, TRANSCRIPT, callType, PASSPORT);
    return calls;
}

/** Отпечаток заданий сценария: схема → sha256 задания. */
export async function scenarioFingerprint(
    name: PromptScenarioName,
    extra: Record<string, unknown>,
): Promise<Record<string, string>> {
    return promptFingerprint(await scenarioCalls(name, extra));
}
