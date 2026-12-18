/**
 * Обычная задача дайджеста остановлена между этапами: по её ключу идёт
 * «Пересчитать» (или нажатие было позже её начала). Не сбой: воркер
 * завершает задачу, ничего не записав и не отправив «готово».
 */
export class DigestSupersededError extends Error {
    constructor(domain: string, date: string) {
        super(
            `[${domain}] дайджест ${date}: «Пересчитать» новее — обычная задача остановлена`,
        );
        this.name = 'DigestSupersededError';
    }
}

/** Проверка между этапами генерации: бросает DigestSupersededError. */
export type DigestCheckpoint = () => Promise<void>;

/** Без «Пересчитать» поверх (тесты, задача пересчёта): проверок нет. */
export const noDigestCheckpoint: DigestCheckpoint = () => Promise.resolve();
