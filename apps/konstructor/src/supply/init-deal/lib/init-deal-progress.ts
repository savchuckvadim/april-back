import type { SupplyInitDealFlow } from '../dto/init-deal.dto';

/**
 * Шаги после создания сервисной сделки — в порядке выполнения.
 *
 * Сама сделка шагом не считается: её защищает поле заявки «Сервисная
 * сделка» и журнал (`dealId`), см. {@link decideInitDealStart}.
 */
export const INIT_DEAL_STEPS = [
    'files',
    'rpa-comment',
    'deal-comment',
    'products',
    'snapshot',
    'participants',
    'variants',
    'ork-tasks',
    'ork-history',
] as const;

export type InitDealStep = (typeof INIT_DEAL_STEPS)[number];

/**
 * Насколько шаг можно повторить, не зная наверняка, что с ним было:
 *
 * - `overwrite` — перезаписывает те же значения (файлы, слепок, ответственные).
 *   Повтор после своей ошибки безопасен; без журнала — нет: человек мог уже
 *   поправить сделку руками, и повтор вернул бы старое;
 * - `guarded` — сам проверяет, сделан ли он (товары — по строкам новой
 *   сделки, варианты — по вариантам в ней). Повторяется всегда;
 * - `single` — один вызов, повтор которого создаёт дубль (комментарий,
 *   задачи ОРК, запись истории). Повторяется, только если вызов точно
 *   не прошёл — упал с ошибкой.
 */
export type InitDealStepRepeat = 'overwrite' | 'guarded' | 'single';

export const INIT_DEAL_STEP_REPEAT: Record<InitDealStep, InitDealStepRepeat> = {
    files: 'overwrite',
    'rpa-comment': 'single',
    'deal-comment': 'single',
    products: 'guarded',
    snapshot: 'overwrite',
    participants: 'overwrite',
    variants: 'guarded',
    'ork-tasks': 'single',
    'ork-history': 'single',
};

/** Названия шагов для людей — в Telegram и README. */
export const INIT_DEAL_STEP_TITLE: Record<InitDealStep, string> = {
    files: 'файлы заявки в сделку',
    'rpa-comment': 'комментарий «Сделка создана» в заявке',
    'deal-comment': 'комментарий «Карточка поставки» в сделке',
    products: 'товары',
    snapshot: 'слепок конструктора',
    participants: 'ответственные компании и контактов',
    variants: 'наборы комплектов',
    'ork-tasks': 'задачи ОРК',
    'ork-history': 'запись истории ОРК',
};

/**
 * started — шаг начат, исход неизвестен (процесс умер посреди шага);
 * failed — шаг бросил ошибку; done — шаг прошёл.
 */
export type InitDealStepState = 'started' | 'failed' | 'done';

export interface InitDealStepMark {
    state: InitDealStepState;
    /** ISO-момент последней смены состояния. */
    at: string;
    error?: string;
}

/**
 * Журнал прогонов по одной заявке (AppCache, 30 дней). Заявка — источник
 * правды для людей (поля «Сервисная сделка» и «Сделка заведена»), журнал —
 * для повтора: какой шаг уже прошёл, а какой нет.
 */
export interface InitDealProgress {
    /** Id созданной сделки; null — сделка ещё не создавалась. */
    dealId: number | null;
    /**
     * ISO-момент начала crm.deal.add. Есть, а `dealId` нет — исход создания
     * неизвестен (таймаут, процесс умер): прежде чем создавать снова, ищем
     * сделку, созданную после этого момента.
     */
    dealCreateStartedAt: string | null;
    /** Id сделки записан в поле заявки «Сервисная сделка». */
    rpaLinked: boolean;
    /** Сценарий, по которому сделка создавалась: повтор и подстраховка берут его же. */
    flow: SupplyInitDealFlow | null;
    steps: Partial<Record<InitDealStep, InitDealStepMark>>;
    /**
     * Журнал заведён по уже существующей сделке (поле заявки заполнили
     * руками, прежний журнал истёк): шага нет в журнале — значит, его
     * судьба неизвестна.
     */
    partial: boolean;
    /** Все шаги прошли (дублирует «Сделка заведена», если поля на портале нет). */
    doneAt: string | null;
    /**
     * Шаги, которые прогон не стал повторять, — их проверяют люди. Пока
     * отметка есть, подстраховка заявку не перезапускает.
     */
    manual: { at: string; steps: InitDealStep[]; reason: string } | null;
}

export const emptyInitDealProgress = (): InitDealProgress => ({
    dealId: null,
    dealCreateStartedAt: null,
    rpaLinked: false,
    flow: null,
    steps: {},
    partial: false,
    doneAt: null,
    manual: null,
});

export type InitDealStepPlan = 'run' | 'skip' | 'manual';

/**
 * Что делать с шагом при прогоне по уже созданной сделке.
 *
 * `progress === null` (или шага нет в журнале с `partial`) — журнала нет
 * или он о другой сделке: что было с шагом, неизвестно.
 */
export function planInitDealStep(
    step: InitDealStep,
    progress: InitDealProgress | null,
): InitDealStepPlan {
    const repeat = INIT_DEAL_STEP_REPEAT[step];
    const mark = progress?.steps[step];
    if (!mark) {
        const unknown = !progress || progress.partial;
        if (!unknown) return 'run';
        return repeat === 'guarded' ? 'run' : 'manual';
    }
    if (mark.state === 'done') return 'skip';
    if (mark.state === 'failed') return 'run';
    // started: процесс умер посреди шага
    return repeat === 'single' ? 'manual' : 'run';
}

/** С чего начинает прогон — решение по полям заявки и журналу. */
export type InitDealStart =
    /** Все шаги прошли раньше — выходим. */
    | { kind: 'done' }
    /**
     * Сделка есть — заново не создаём, доделываем шаги. `progress` null,
     * если журнал о ней ничего не знает.
     */
    | { kind: 'resume'; dealId: number; progress: InitDealProgress | null }
    /**
     * В заявке сделки нет, а журнал её знает: запись в заявку не прошла
     * или поле очистили. Проверяем, жива ли сделка: жива — берём её,
     * удалена — создаём новую.
     */
    | { kind: 'adopt'; dealId: number; progress: InitDealProgress }
    /** Создание начиналось, а чем закончилось — неизвестно: сначала ищем. */
    | { kind: 'verify-created'; startedAt: string }
    /** Сделки не было — создаём. */
    | { kind: 'create' };

export interface InitDealStartInput {
    /** «Сделка заведена» в заявке; null — поля на портале нет. */
    rpaDone: boolean | null;
    /** «Сервисная сделка» в заявке; undefined — поля на портале нет. */
    rpaDealId: number | null | undefined;
    progress: InitDealProgress | null;
}

/**
 * Решение в начале прогона. Пока поле заявки есть, верим заявке: её видят
 * и правят люди. Поля нет — журналу.
 */
export function decideInitDealStart(input: InitDealStartInput): InitDealStart {
    const { progress } = input;
    const done =
        input.rpaDone === null ? Boolean(progress?.doneAt) : input.rpaDone;
    if (done) return { kind: 'done' };

    const rpaDealId =
        input.rpaDealId === undefined
            ? (progress?.dealId ?? null)
            : input.rpaDealId;
    if (rpaDealId) {
        const trusted =
            progress && progress.dealId === rpaDealId ? progress : null;
        return { kind: 'resume', dealId: rpaDealId, progress: trusted };
    }
    if (progress?.dealId) {
        return { kind: 'adopt', dealId: progress.dealId, progress };
    }
    if (progress?.dealCreateStartedAt) {
        return {
            kind: 'verify-created',
            startedAt: progress.dealCreateStartedAt,
        };
    }
    return { kind: 'create' };
}

/**
 * Сделки, найденные после неизвестного исхода создания: одна — она и есть,
 * ни одной — создание не прошло, больше одной — разбираются люди.
 */
export type InitDealVerifyVerdict =
    | { kind: 'adopt'; dealId: number }
    | { kind: 'create' }
    | { kind: 'manual'; reason: string };

export function decideAfterVerify(
    foundDealIds: readonly number[] | null,
): InitDealVerifyVerdict {
    if (foundDealIds === null) {
        return {
            kind: 'manual',
            reason: 'в заявке нет компании — искать созданную сделку не по чему',
        };
    }
    if (foundDealIds.length === 1 && foundDealIds[0]) {
        return { kind: 'adopt', dealId: foundDealIds[0] };
    }
    if (foundDealIds.length === 0) return { kind: 'create' };
    return {
        kind: 'manual',
        reason: `найдено ${foundDealIds.length} сервисных сделок компании (${foundDealIds.join(', ')}) — какая из них наша, решают люди`,
    };
}
