import { DuplicateEntityType } from '../type/duplicate.type';

/**
 * Массовый поиск дублей (импорт базы клиентов, этап 2).
 *
 * В отличие от {@link DuplicateSearchService.search} (одна сущность → кандидаты
 * со счётом) здесь сотни и тысячи компаний импорта проверяются за один прогон:
 * значения всех компаний собираются вместе, уходят пачками в Битрикс, а
 * ответы раскладываются обратно по ключам компаний — с тем значением, по
 * которому нашлось совпадение. Только чтение.
 */

/** Признак, по которому нашлось совпадение. */
export const BULK_DUPLICATE_VIAS = ['inn', 'phone', 'email', 'title'] as const;
export type BulkDuplicateVia = (typeof BULK_DUPLICATE_VIAS)[number];

/** Объект-enum признаков: типизированный доступ без строковых литералов. */
export const BULK_VIA = {
    inn: 'inn',
    phone: 'phone',
    email: 'email',
    title: 'title',
} as const satisfies { [Via in BulkDuplicateVia]: Via };

/** Где ищем: компании и контакты (лиды и сделки импорт не трогает). */
export type BulkDuplicateEntityType =
    | DuplicateEntityType.COMPANY
    | DuplicateEntityType.CONTACT;

/** Значения одной компании импорта. */
export interface BulkDuplicateQuery {
    /** Ключ компании импорта (`inn:…` / `title:…`). */
    key: string;
    /** Валидные ИНН (10/12 цифр). */
    inns: string[];
    /**
     * Телефоны цифрами с кодом страны (79281112233). Десять цифр без кода
     * тоже принимаются; в findbycomm уходят оба написания (findByCommPhones).
     */
    phones: string[];
    emails: string[];
    /** Названия как в файле; совпадение — точное (как правило склейки). */
    titles: string[];
}

/** Сущность Битрикса для показа: что это, чья, создана ли нашим импортом. */
export interface BulkDuplicateEntityRef {
    entityType: BulkDuplicateEntityType;
    id: number;
    title: string | null;
    assignedById: number | null;
    /** importId, если сущность создана нашим импортом (метка ORIGINATOR_ID/ORIGIN_ID). */
    createdByImport?: string;
}

/** Одно совпадение компании импорта с сущностью портала. */
export interface BulkDuplicateMatch extends BulkDuplicateEntityRef {
    via: BulkDuplicateVia;
    /** Значение компании импорта, которое совпало. */
    value: string;
    /** Чем нашли: `RQ_INN`, `UF_CRM_…`, `findbycomm`, `=TITLE`. */
    source: string;
    /** Для контакта — его компания (для показа). */
    companies?: BulkDuplicateEntityRef[];
}

export interface BulkDuplicateKeyResult {
    key: string;
    matches: BulkDuplicateMatch[];
}

/** Фазы прогона — для прогресса. */
export const BULK_DUPLICATE_PHASES = [
    'search',
    'split',
    'enrich',
    'companies',
] as const;
export type BulkDuplicatePhase = (typeof BULK_DUPLICATE_PHASES)[number];

export interface BulkDuplicateProgress {
    phase: BulkDuplicatePhase;
    /** Отправлено команд фазы. */
    done: number;
    /** Всего команд фазы. */
    total: number;
    /** HTTP-запросов к порталу с начала прогона. */
    requests: number;
}

export interface BulkDuplicateStats {
    commands: number;
    requests: number;
    durationMs: number;
}

export interface BulkDuplicateResult {
    /** По одному элементу на каждый ключ входа, в том же порядке. */
    results: BulkDuplicateKeyResult[];
    stats: BulkDuplicateStats;
    warnings: string[];
}

/** Как бережно ходить в портал и как сообщать о ходе работы. */
export interface BulkDuplicateRunOptions {
    /** Команд в одной пачке (1–50). */
    batchSize: number;
    /** Пауза между пачками, мс. */
    pauseMs: number;
    onProgress?: (progress: BulkDuplicateProgress) => Promise<void> | void;
    /** Проверяется перед каждой пачкой; true — прогон прерывается. */
    isCancelled?: () => Promise<boolean> | boolean;
    /** Подмена ожидания (тесты). */
    sleep?: (ms: number) => Promise<void>;
}

/** Прогон остановлен по запросу — не ошибка портала. */
export class BulkDuplicateCancelledError extends Error {
    constructor() {
        super('Проверка дублей остановлена');
        this.name = 'BulkDuplicateCancelledError';
    }
}
