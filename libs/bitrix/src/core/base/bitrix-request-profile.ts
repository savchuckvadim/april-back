import * as http from 'http';
import * as https from 'https';
import {
    BITRIX_CALL_CLASS,
    BitrixCallClass,
    type BitrixCallContext,
} from '../context/bitrix-call-context';

/**
 * Сроки и повторы одного обращения в Битрикс — по классу вызова.
 *
 * До 05.10.2026 профиль был один на всех: 300 с на попытку и две повторные
 * с паузой 30 с — до 16 минут на один вызов. Для ночного обхода это
 * терпимо, а менеджер, открывший карточку, всё это время смотрел на
 * скелетон, хотя nginx рвал его запрос уже через 5 минут и обработчик
 * дальше ходил в Битрикс впустую.
 *
 * Интерактиву — короткий таймаут и одна быстрая повторная попытка: лучше
 * быстро показать «не получилось, повторите», чем держать соединение. Фону
 * оставлены прежние длинные сроки: тяжёлые пачки отчётов в 30 секунд не
 * укладываются, а торопиться им некуда.
 */
export interface BitrixRequestProfile {
    /** Таймаут одной попытки, мс. */
    timeoutMs: number;
    /** Сколько повторных попыток после первой. */
    retries: number;
    /** Пауза перед повтором после таймаута, мс. */
    timeoutPauseMs: number;
    /** Пауза перед повтором, когда Битрикс ответил «занят» (503), мс. */
    busyPauseMs: number;
    /**
     * Сколько ВСЕГО попыток у сбоя 5xx («Internal server error» облака);
     * не задано — столько же, сколько у остальных (`retries` + 1).
     *
     * Зачем отдельно (gsv, 21.12.2026): 500 Битрикс отдаёт всплесками по
     * несколько минут, и двух попыток с паузой 10 с на такой всплеск не
     * хватает — за сутки 25 запросов исчерпали попытки, из них 4 на ЗАПИСЬ.
     * Прочие повторяемые сбои (таймаут, обрыв, лимит) лечатся быстро,
     * им лишние попытки ни к чему.
     */
    transientRetries?: number;
    /**
     * Паузы перед повторами после 5xx, мс — по одной на повтор. Короче
     * списка повторов — дальше берётся последняя. Не задано — `busyPauseMs`
     * на каждый повтор.
     */
    transientPausesMs?: readonly number[];
    /** Пауза перед повтором при превышении лимита запросов, мс. */
    queryLimitPauseMs: number;
    /** Пауза перед повтором после обрыва соединения (socket hang up), мс. */
    connectionResetPauseMs: number;
}

export const BITRIX_REQUEST_PROFILES: Record<
    BitrixCallClass,
    BitrixRequestProfile
> = {
    [BITRIX_CALL_CLASS.interactive]: {
        timeoutMs: 30_000,
        retries: 1,
        timeoutPauseMs: 1_000,
        busyPauseMs: 2_000,
        queryLimitPauseMs: 3_000,
        connectionResetPauseMs: 500,
        /*
         * Интерактиву лишние попытки ни к чему: менеджер ждёт ответа, а
         * nginx рвёт запрос. Одна повторная, как и было, только пауза чуть
         * больше — всплеск 500 за 2 секунды обычно не проходит.
         */
        transientRetries: 2,
        transientPausesMs: [3_000],
    },
    [BITRIX_CALL_CLASS.background]: {
        timeoutMs: 300_000,
        retries: 2,
        timeoutPauseMs: 30_000,
        busyPauseMs: 10_000,
        queryLimitPauseMs: 35_000,
        connectionResetPauseMs: 2_000,
        /*
         * Фону торопиться некуда, а всплеск 500 длится минутами: три
         * попытки с растущими паузами перекрывают около полутора минут
         * против прежних 10 секунд (gsv 21.12.2026 — 4 потерянных записи).
         */
        transientRetries: 4,
        transientPausesMs: [10_000, 30_000, 60_000],
    },
};

/**
 * Сроки и повторы обращения: профиль класса, а повторы после 5xx — свои,
 * если работа попросила больше, чем даёт класс (`transientPausesMs`
 * контекста). Меньше или столько же — остаётся класс: фон и так терпеливее.
 */
export const bitrixRequestProfileOf = ({
    callClass,
    transientPausesMs,
}: Pick<
    BitrixCallContext,
    'callClass' | 'transientPausesMs'
>): BitrixRequestProfile => {
    const profile = BITRIX_REQUEST_PROFILES[callClass];
    const classRetries = profile.transientRetries ?? profile.retries + 1;
    return transientPausesMs && transientPausesMs.length + 1 > classRetries
        ? {
              ...profile,
              transientPausesMs,
              transientRetries: transientPausesMs.length + 1,
          }
        : profile;
};

/** Обращение длилось дольше — пишем предупреждение с методом и источником. */
export const SLOW_BITRIX_REQUEST_MS = 5_000;

/**
 * Фоновый запрос, на который Битрикс потратил больше этого (`time.processing`),
 * — тяжёлый: после него фон делает паузу той же длины.
 *
 * Зачем (разбор нагрузки 05.10.2026, пункт 3.5): кроме частоты у Битрикса
 * есть лимит времени работы метода — 480 секунд за 10 минут на портал.
 * Ограничитель считает запросы, а не их тяжесть, и обход всей воронки или
 * отчёт по тысячам задач выедал этот лимит у менеджеров. Пауза размером с
 * тяжесть запроса растягивает такую работу во времени сама собой.
 */
export const HEAVY_BACKGROUND_PROCESSING_SEC = 2;

/** Самая длинная пауза после тяжёлого фонового запроса. */
export const MAX_BACKGROUND_COOLDOWN_MS = 10_000;

/** Пауза после фонового запроса; 0 — запрос лёгкий. */
export const backgroundCooldownMs = (processingSec: number | null): number =>
    processingSec !== null && processingSec > HEAVY_BACKGROUND_PROCESSING_SEC
        ? Math.min(Math.round(processingSec * 1000), MAX_BACKGROUND_COOLDOWN_MS)
        : 0;

/**
 * Порог лимита времени метода, секунды: пока Битрикс отдаёт `operating`
 * ниже, работе, которую ждёт человек или начал менеджер, пауза после
 * тяжёлого ответа не нужна. Лимит — 480 с за 10 минут на метод; порог —
 * половина, до предела остаётся запас на всплеск (решение владельца
 * 22.12.2026).
 */
export const AWAITED_COOLDOWN_OPERATING_SEC = 240;

/** Что известно об ответе, чтобы решить, нужна ли пауза. */
export interface BackgroundCooldownInput {
    /** `time.processing` ответа, секунды. */
    processingSec: number | null;
    /** Самое большое `operating` ответа (по командам пачки), секунды. */
    operatingSec: number | null;
    /** Ждёт человек или начал менеджер (`goesAheadOfBackground`). */
    awaitedByPerson: boolean;
}

/**
 * Пауза после ответа на фоновый запрос. Прочей фоновой работе — как раньше
 * (`backgroundCooldownMs`). Работе, которую ждёт человек или начал
 * менеджер, — только если Битрикс близок к лимиту времени метода
 * (`operating` не ниже порога).
 */
export const backgroundPauseMs = ({
    processingSec,
    operatingSec,
    awaitedByPerson,
}: BackgroundCooldownInput): number => {
    const cooldown = backgroundCooldownMs(processingSec);
    if (!awaitedByPerson) return cooldown;
    const nearLimit =
        operatingSec !== null && operatingSec >= AWAITED_COOLDOWN_OPERATING_SEC;
    return nearLimit ? cooldown : 0;
};

/**
 * Общий пул соединений с Битриксом — один на процесс.
 *
 * Раньше каждый `pbxService.init` (7–8 на одно открытие сделки) создавал
 * свои агенты: соединения между экземплярами не переиспользовались, и
 * первый запрос каждого экземпляра начинался с нового TLS-рукопожатия.
 * Агент — это только пул сокетов; сам экземпляр Bitrix по-прежнему
 * создаётся на каждый вызов и ни с кем не делится (правило проекта).
 *
 * maxSockets ограничивает число одновременных соединений с одним порталом:
 * больше лимит Битрикса всё равно не пропустит, а без предела всплеск
 * открыл бы сотни сокетов.
 *
 * timeout — простой сокета в пуле: Node закрывает свободное соединение сам,
 * раньше, чем это сделает сервер Битрикса. Без него простаивавший сокет
 * закрывал сервер, следующий запрос брал его из пула и падал с
 * «socket hang up» (gsr 02.11.2026). На активный запрос этот срок не
 * влияет: его таймаут задаёт профиль вызова (axios переустанавливает его
 * на время запроса).
 */
export const BITRIX_AGENT_IDLE_TIMEOUT_MS = 20_000;

const AGENT_OPTIONS = {
    keepAlive: true,
    maxSockets: 32,
    maxFreeSockets: 8,
    timeout: BITRIX_AGENT_IDLE_TIMEOUT_MS,
} as const;

export const BITRIX_HTTP_AGENT = new http.Agent(AGENT_OPTIONS);
export const BITRIX_HTTPS_AGENT = new https.Agent(AGENT_OPTIONS);
