import { AsyncLocalStorage } from 'async_hooks';

/**
 * Класс текущей работы: человек ждёт у экрана или это фон.
 *
 * Зачем (разбор нагрузки 05.10.2026). Лимит Битрикса — 2 запроса в секунду
 * на портал, общий на все наши приложения. Ограничитель не различал, кто
 * спрашивает: ночной обход сделок, отчёт по дублям и AI-разбор звонков
 * стояли в одной очереди с менеджером, открывшим карточку, и выедали запас.
 * Теперь у каждой работы есть класс, и потребители ограниченного ресурса
 * (первый — ограничитель запросов Битрикса) держат менеджерам место.
 *
 * Класс не передаётся параметром через сотни вызовов — он лежит в
 * асинхронном контексте (AsyncLocalStorage) и читается там, где нужен.
 * Контекст наследуется всей асинхронной работой, начатой внутри него, —
 * в том числе НЕ ожидаемой (`void doWork()`): фон, запущенный из
 * HTTP-запроса, обязан понизить класс сам (`runAsBackground`).
 */
export const CALL_CLASS = {
    /** Человек ждёт у экрана: открытие карточки, отчёт, присоединение. */
    interactive: 'interactive',
    /** Кроны, очереди, вебхуки роботов, AI — подождут. */
    background: 'background',
} as const;

export type CallClass = (typeof CALL_CLASS)[keyof typeof CALL_CLASS];

/**
 * Типы карточек, над которыми идёт работа, — для подписи тревог и журнала
 * сбоев Битрикса («сделка 26735»).
 */
export const CALL_ENTITY_TYPES = [
    'deal',
    'company',
    'lead',
    'contact',
    'task',
    'smart',
] as const;

export type CallEntityType = (typeof CALL_ENTITY_TYPES)[number];

/** Карточка, ради которой идёт работа. */
export interface CallEntity {
    type: CallEntityType;
    id: string;
}

/** Сотрудник, от имени которого идёт работа. */
export interface CallActor {
    userId: number;
    name?: string;
}

export interface CallContext {
    callClass: CallClass;
    /** Кто работает — маршрут, имя крона или очереди. Для логов. */
    source: string;
    /**
     * Что делаем — по-русски, для людей: «Отчёт «Звонки»», «Хук: холодный
     * обзвон», «Крон: подстраховка ХО». Попадает в тревоги и журнал сбоев.
     */
    operation?: string;
    /** Портал, если работа идёт ради одного портала. */
    domain?: string;
    entity?: CallEntity;
    actor?: CallActor;
    /**
     * Свой таймаут одного обращения к внешнему API, мс, — когда работе нужно
     * больше, чем даёт её класс. Нет — берётся таймаут класса.
     */
    requestTimeoutMs?: number;
    /**
     * Своё число повторов обращения — для необязательных коротких чтений,
     * которым лучше не ждать (0 — одна попытка). Нет — повторы класса.
     */
    requestRetries?: number;
    /**
     * Свои паузы перед повторами после сбоя 5xx, мс, — по одной на повтор
     * (их число и есть число повторов). Для чтения, без которого работа
     * падает целиком: оно терпит всплеск 500 дольше, чем даёт класс. Нет —
     * повторы класса. Прочие сбои (таймаут, обрыв, лимит) не затронуты.
     */
    transientPausesMs?: readonly number[];
    /**
     * Результат фоновой по классу работы ждёт человек (отчёт, дайджест по
     * кнопке). Класс, доля ограничителя, таймауты и повторы остаются
     * фоновыми; признак читает ядро Битрикса: такой работе не нужна пауза
     * после тяжёлого ответа, пока лимит времени метода далёк от предела, а
     * место фона портала пропускает её сразу, как человека (core/lane).
     * Нет признака — работа никого не ждёт.
     */
    awaitedByPerson?: boolean;
    /**
     * Фоновая работа — ответ на HTTP-запрос (ручка с `@BackgroundCalls`)
     * или общая сборка, которую может подхватить ручка (`runAsHttpAnswer`):
     * соединение открыто, пока она идёт, и прокси оборвёт его через
     * несколько минут. Долгих пауз такой работе нельзя — ядро Битрикса не
     * ждёт ей сброса лимита времени метода. Нет признака — не HTTP.
     */
    answersHttpRequest?: boolean;
    /**
     * Работа начата действием менеджера (отчёт «Звонков», кнопка, хук
     * бизнес-процесса): у экрана её не ждут, но результат обязан дойти.
     * Решение владельца 24.12.2026: такие действия в приоритете, а метод
     * Битрикса занят — ждать до 10 минут и выполнить, а не отказывать.
     * Ядро Битрикса: место фона портала — сразу, как человеку, паузы после
     * тяжёлого ответа нет; при лимите времени метода — пауза до сброса и
     * повтор, как у фона. Держит HTTP-соединение (`answersHttpRequest`) —
     * долгой паузы нет. Ставится `runAsManagerAction`.
     */
    managerAction?: boolean;
}

/** Настройки интерактивной работы. */
export interface InteractiveWorkOptions {
    /** См. CallContext.requestTimeoutMs. */
    requestTimeoutMs?: number;
}

/** Описание работы, которое дописывают по ходу (см. annotateCallContext). */
export type CallContextAnnotation = Partial<
    Pick<CallContext, 'operation' | 'domain' | 'entity' | 'actor'>
>;

const storage = new AsyncLocalStorage<CallContext>();

/**
 * Без контекста работа считается ФОНОВОЙ. Кроны и обработчики очередей
 * контекст не ставят — значит, забытая разметка не отнимет место у
 * менеджеров; интерактив помечается явно (HTTP-запросы — автоматически,
 * см. call-context.middleware).
 */
const DEFAULT_CONTEXT: CallContext = {
    callClass: CALL_CLASS.background,
    source: 'unmarked',
};

export const getCallContext = (): CallContext =>
    storage.getStore() ?? DEFAULT_CONTEXT;

/**
 * Результат работы ждёт человек: интерактив или фон с признаком
 * `awaitedByPerson` (отчёт, дайджест по кнопке). Одно правило для ядра
 * Битрикса (место фона, лимит времени метода) и для работы, которая решает,
 * каким классом читать.
 */
export const isAwaitedByPerson = (
    context: CallContext = getCallContext(),
): boolean =>
    context.callClass === CALL_CLASS.interactive ||
    context.awaitedByPerson === true;

/**
 * Работа не стоит в очереди за фоном: её ждёт человек или её начал
 * менеджер. Одно правило для места фона портала и для паузы после тяжёлого
 * ответа Битрикса.
 */
export const goesAheadOfBackground = (
    context: CallContext = getCallContext(),
): boolean => isAwaitedByPerson(context) || context.managerAction === true;

/**
 * Работе можно сделать долгую паузу (минуты): её никто не ждёт у экрана или
 * это действие менеджера, которое обязано дойти. HTTP-соединение держать
 * столько нельзя никому.
 */
export const canWaitLong = (context: CallContext = getCallContext()): boolean =>
    context.answersHttpRequest !== true &&
    (context.managerAction === true || !isAwaitedByPerson(context));

/**
 * Признаки, которые вложенная работа берёт у внешней: соединение
 * по-прежнему ждёт ответа, действие менеджера по-прежнему обязано дойти.
 */
const inheritMarks = (
    context: CallContext,
    outer: CallContext | undefined,
): CallContext => {
    if (outer?.answersHttpRequest) context.answersHttpRequest = true;
    if (outer?.managerAction) context.managerAction = true;
    return context;
};

export const runWithCallContext = <T>(context: CallContext, work: () => T): T =>
    storage.run(context, work);

/** Работа для человека у экрана (в т.ч. очередь, исполняющая его отчёт). */
export const runAsInteractive = <T>(
    source: string,
    work: () => T,
    options: InteractiveWorkOptions = {},
): T => {
    const context = inheritMarks(
        { callClass: CALL_CLASS.interactive, source },
        storage.getStore(),
    );
    if (options.requestTimeoutMs) {
        context.requestTimeoutMs = options.requestTimeoutMs;
    }
    return runWithCallContext(context, work);
};

/**
 * Фоновая работа, запущенная внутри HTTP-запроса: вебхук робота, ручной
 * запуск крона. Сам запрос помечен интерактивным — здесь класс понижается.
 * Контекст новый: признаки внешней работы, в том числе `managerAction`,
 * сюда не переходят — фон, начатый действием менеджера, остаётся фоном.
 */
export const runAsBackground = <T>(source: string, work: () => T): T =>
    runWithCallContext({ callClass: CALL_CLASS.background, source }, work);

/**
 * Работа, результат которой может уйти ответом на HTTP-запрос, кто бы её
 * ни начал: общая сборка, которую подхватывают ручки (снимок отдела).
 * Идёт в КОПИИ текущего контекста с признаком `answersHttpRequest`: ядро
 * Битрикса не ждёт ей сброса лимита времени метода, и ручка, подхватившая
 * сборку крона или фоновой пересборки, не висит до 10 минут. Класс и
 * описание работы — прежние; внешний контекст не меняется (и подпись,
 * дописанная внутри, остаётся в копии).
 */
export const runAsHttpAnswer = <T>(work: () => T): T =>
    runWithCallContext({ ...getCallContext(), answersHttpRequest: true }, work);

/**
 * Работа начата действием менеджера (см. `CallContext.managerAction`).
 * Идёт в КОПИИ текущего контекста с признаком: класс и описание работы —
 * прежние, внешний контекст не меняется.
 *
 * Ставить там, где действие исполняется вне HTTP (очередь) или в ручке с
 * `@BackgroundCalls`: обычная ручка признака `answersHttpRequest` не
 * несёт, и ядро Битрикса держало бы её соединение до 10 минут.
 */
export const runAsManagerAction = <T>(work: () => T): T =>
    runWithCallContext({ ...getCallContext(), managerAction: true }, work);

/**
 * Чтение, которое обязано дождаться конца всплеска 5xx внешнего API (см.
 * `CallContext.transientPausesMs`). Идёт в КОПИИ текущего контекста: класс
 * и описание работы — прежние, остальная работа повторяет как раньше.
 *
 * ТОЛЬКО для чтения: сбой 5xx не значит, что запись не выполнена, и лишний
 * повтор записи задвоил бы её.
 */
export const runAsPatientRead = <T>(
    transientPausesMs: readonly number[],
    work: () => T,
): T => runWithCallContext({ ...getCallContext(), transientPausesMs }, work);

/**
 * Дописать в ТЕКУЩИЙ контекст, что за работа идёт: операцию, портал,
 * карточку, сотрудника. Контекст — один объект на всю асинхронную работу
 * внутри него, поэтому дописанное видно и дальше по цепочке вызовов (так
 * тревога Битрикса узнаёт, ради какой карточки шёл запрос).
 *
 * Пустые поля патча ничего не стирают. Вне контекста (крон без разметки,
 * тест) — ничего не делает: подпись тревог не стоит падения работы.
 *
 * Подпись, собираемая из DTO или данных джоба, передаётся функцией:
 * `annotateCallContext(() => eventReportCallContext(dto))` — тогда и
 * ошибка сборки (неожиданная форма данных) не ломает ручку или очередь.
 */
export const annotateCallContext = (
    patch: CallContextAnnotation | (() => CallContextAnnotation),
): void => {
    try {
        const store = storage.getStore();
        if (!store) return;
        const value = typeof patch === 'function' ? patch() : patch;
        if (value.operation !== undefined) store.operation = value.operation;
        if (value.domain !== undefined) store.domain = value.domain;
        if (value.entity !== undefined) store.entity = value.entity;
        if (value.actor !== undefined) store.actor = value.actor;
    } catch {
        // Подпись — вспомогательная: работа идёт дальше без неё.
    }
};

/**
 * Точка входа фоновой работы (крон, обработчик очереди): на каждый вызов —
 * свой фоновый контекст, параллельные джобы друг друга не видят.
 *
 * Вложенный вызов (ручной запуск крона из HTTP, помеченный метод зовёт
 * другой помеченный) описание работы не теряет: операция, портал, карточка
 * и сотрудник берутся у внешнего контекста, меняется только source.
 * Так же переходят `answersHttpRequest` и `managerAction` (inheritMarks).
 */
export const runAsCallSource = <T>(
    source: string,
    operation: string | undefined,
    work: () => T,
): T => {
    const outer = storage.getStore();
    const context: CallContext = {
        callClass: CALL_CLASS.background,
        source,
    };
    const inheritedOperation = outer?.operation ?? operation;
    if (inheritedOperation) context.operation = inheritedOperation;
    if (outer?.domain) context.domain = outer.domain;
    if (outer?.entity) context.entity = outer.entity;
    if (outer?.actor) context.actor = outer.actor;
    return runWithCallContext(inheritMarks(context, outer), work);
};

/**
 * Точка входа фоновой по классу работы, результат которой ждёт человек
 * (обработчик очереди его отчёта). Как `runAsCallSource` (описание работы
 * берётся у внешнего контекста), плюс признак `awaitedByPerson`. Признак
 * живёт только в этом контексте: вложенный `runAsCallSource` и соседние
 * задачи его не наследуют.
 */
export const runAsAwaitedCallSource = <T>(
    source: string,
    operation: string | undefined,
    work: () => T,
): T =>
    runAsCallSource(source, operation, () => {
        const store = storage.getStore();
        if (store) store.awaitedByPerson = true;
        return work();
    });

/** Карточка для контекста; пустой или нулевой id — карточки нет. */
export const callEntity = (
    type: CallEntityType,
    id: string | number | null | undefined,
): CallEntity | undefined => {
    const text = id === null || id === undefined ? '' : String(id).trim();
    return text && text !== '0' ? { type, id: text } : undefined;
};

/**
 * Сотрудник для контекста: число или `user_12` (так id печатают роботы и
 * бизнес-процессы Битрикса); пусто или мусор — сотрудника нет.
 */
export const callActor = (
    userId: string | number | null | undefined,
    name?: string,
): CallActor | undefined => {
    if (userId === null || userId === undefined) return undefined;
    const id = Number(
        String(userId)
            .trim()
            .replace(/^user_/i, ''),
    );
    if (!Number.isInteger(id) || id <= 0) return undefined;
    const cleanName = name?.trim();
    return cleanName ? { userId: id, name: cleanName } : { userId: id };
};
