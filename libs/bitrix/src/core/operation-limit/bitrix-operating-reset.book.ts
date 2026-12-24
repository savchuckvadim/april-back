import { BITRIX_OPERATING_RESET_BOOK_SIZE } from './bitrix-operation-limit.const';

/**
 * Книга сбросов: когда у метода портала уйдёт из окна лимита самая старая
 * корзина (`time.operating_reset_at` последнего удачного ответа).
 *
 * Зачем: в ответе-отказе OPERATION_TIME_LIMIT момента сброса может не быть,
 * а документация Битрикса велит брать его из последнего удачного ответа
 * этого метода. Экземпляр Битрикса живёт один вызов, поэтому помнит процесс.
 *
 * Не @Injectable и без Битрикса: только моменты времени по ключу
 * «портал · метод» (правило проекта про состояние в сервисах не задето).
 * Размер ограничен — самая давняя запись уходит первой.
 */
export class BitrixOperatingResetBook {
    private readonly resets = new Map<string, number>();

    constructor(
        private readonly capacity: number = BITRIX_OPERATING_RESET_BOOK_SIZE,
    ) {}

    /** Запомнить момент сброса метода портала, мс. */
    remember(domain: string, method: string, resetAtMs: number): void {
        const key = bookKey(domain, method);
        // Свежая запись — в конец: вытесняется самая давняя.
        this.resets.delete(key);
        this.resets.set(key, resetAtMs);
        if (this.resets.size <= this.capacity) return;
        for (const oldest of this.resets.keys()) {
            this.resets.delete(oldest);
            break;
        }
    }

    /** Ближайший сброс метода портала; прошёл или неизвестен — null. */
    upcoming(domain: string, method: string, now: number): number | null {
        const key = bookKey(domain, method);
        const resetAt = this.resets.get(key);
        if (resetAt === undefined) return null;
        if (resetAt > now) return resetAt;
        this.resets.delete(key);
        return null;
    }
}

const bookKey = (domain: string, method: string): string =>
    `${domain} ${method}`;

/** Книга процесса — общая для всех экземпляров Битрикса. */
export const BITRIX_OPERATING_RESETS = new BitrixOperatingResetBook();
