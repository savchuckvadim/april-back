/**
 * Проверка здоровья сервера оплат: /api/health и /api/ready.
 *
 * Типы ответов сервера здесь РУЧНЫЕ: схема этих путей ещё не скопирована в
 * openapi/pay.openapi.json (документация закрыта авторизацией), форма
 * известна со слов разработчика сервера. Пути уже в выборке контракта
 * (tools/contract.ts): после `npm run april-connect:contract` сверить разбор
 * в health.response.ts со сгенерированными типами. До тех пор разбор
 * терпимый: истина — HTTP-код, из тела берём, что удаётся.
 */

/** Ожидаемое тело 200 у /api/health (ручной тип, см. шапку файла). */
export interface AprilConnectHealthBody {
    status: string;
    version: string;
    time: string;
}

/**
 * Ожидаемое тело /api/ready, 200 и 503 (ручной тип, см. шапку файла). Точная
 * форма неизвестна: checks может быть словарём «имя → проверка» или списком.
 */
export interface AprilConnectReadyBody {
    checks:
        | Record<string, { ok: boolean; detail?: string; error?: string }>
        | Array<{ name: string; ok: boolean; detail?: string; error?: string }>;
}

/** Итог /api/health: сервер жив и принял ключ. */
export interface AprilConnectHealthProbe {
    ok: boolean;
    /** HTTP-код ответа; null — ответа не было (сеть, таймаут) или запрос не делался. */
    httpStatus: number | null;
    /** Версия сервера из ответа. */
    version: string | null;
    /** Время сервера из ответа, как прислал сервер. */
    serverTime: string | null;
    /** Что не так — по-русски; null, если ok. */
    error: string | null;
    /** Сколько шёл опрос вместе с повторами, мс. */
    durationMs: number;
}

/** Одна проверка из ответа /api/ready (config, db, yookassa…). */
export interface AprilConnectReadyCheck {
    name: string;
    ok: boolean;
    /** Пояснение сервера (detail/error/message), не длиннее 200 знаков. */
    detail: string | null;
}

/** Итог /api/ready: настройки магазина, БД и ЮKassa для домена. */
export interface AprilConnectReadyProbe {
    ok: boolean;
    httpStatus: number | null;
    /** Проверки из тела ответа; пусто — тело не разобрано или ответа не было. */
    checks: AprilConnectReadyCheck[];
    error: string | null;
    durationMs: number;
}

/** Отчёт проверки здоровья сервера оплат. Ключа в нём нет никогда. */
export interface AprilConnectHealthReport {
    /** Когда начата проверка, ISO. */
    checkedAt: string;
    /** Сколько шла проверка целиком, мс. */
    durationMs: number;
    /** Хост сервера оплат (без пути и ключа); null — адрес не прочитан. */
    server: string | null;
    /** Ключ задан. false — функция выключена, сервер не опрашивался. */
    configured: boolean;
    /** Всё зелёное: ключ задан, health и ready в порядке. */
    ok: boolean;
    /**
     * Почему сервер не опрашивался (ключ не задан, адрес отклонён, настройки
     * не прочитаны); null — опрос был.
     */
    error: string | null;
    health: AprilConnectHealthProbe;
    ready: AprilConnectReadyProbe;
}
