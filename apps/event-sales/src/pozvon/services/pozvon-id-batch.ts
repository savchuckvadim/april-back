import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { getErrorDetails } from '@/shared';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { toBitrixId } from '../lib/pozvon-tail-owners';

/** Сколько id в одном чтении — страница списка Битрикса. */
const CHUNK = 50;

/**
 * Пакет одинаковых команд по id (завершить задачу, сдвинуть элемент) и
 * чтение состояний назад. Нужен там, где не подходит
 * `PozvonVerifiedWriter`: тот пишет ПОЛЯ сделок и компаний, а задача
 * завершается методом.
 *
 * Почему вообще читать назад — см. `PozvonVerifiedWriter`: ошибка базы в
 * одной команде откатывает весь пакет, а Битрикс отвечает успехом.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonIdBatch {
    private readonly logger = new Logger(PozvonIdBatch.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {}

    /**
     * По команде на id, каждая — своя группа пакета. Возвращает id, за
     * которые ответ НЕ ручается: Битрикс отказал либо пакет не дошёл.
     */
    async send(
        ids: readonly number[],
        kind: string,
        enqueue: (key: string, id: number) => unknown,
    ): Promise<Set<number>> {
        const buffer = new SalesBatchGroupBuffer(this.bitrix);
        try {
            for (const id of ids) {
                buffer.queue(() => {
                    enqueue(`pozvon_tail_${kind}_${id}`, id);
                });
                await buffer.endGroup();
            }
            await buffer.flush();
        } catch (error) {
            this.warn(`пакет ${kind} не отправлен — проверю чтением`, error);
            return new Set(ids);
        }
        const failed = new Set<number>();
        for (const result of buffer.getResults()) {
            if (Array.isArray(result.result_error)) continue;
            for (const key of Object.keys(result.result_error)) {
                failed.add(toBitrixId(key.split('_').pop()));
            }
        }
        return failed;
    }

    /** Состояния по id частями по 50; чтение не удалось — null. */
    async states(
        ids: readonly number[],
        label: string,
        read: (chunk: number[]) => Promise<ReadonlyArray<[unknown, unknown]>>,
    ): Promise<Map<number, string> | null> {
        const states = new Map<number, string>();
        try {
            for (let i = 0; i < ids.length; i += CHUNK) {
                for (const [id, state] of await read(ids.slice(i, i + CHUNK))) {
                    states.set(
                        toBitrixId(id),
                        typeof state === 'string' || typeof state === 'number'
                            ? String(state)
                            : '',
                    );
                }
            }
            return states;
        } catch (error) {
            this.warn(`${label} не прочитаны назад`, error);
            return null;
        }
    }

    /** Одиночный вызов: его ответу верить можно — отката соседей нет. */
    async single(
        label: string,
        call: () => Promise<unknown>,
    ): Promise<boolean> {
        try {
            await call();
            return true;
        } catch (error) {
            this.warn(`${label} не закрыта по одной`, error);
            return false;
        }
    }

    private warn(text: string, error: unknown): void {
        this.logger.warn(
            `[pozvon][хвосты] ${this.domain}: ${text} (${getErrorDetails(error).message})`,
            { domain: this.domain },
        );
    }
}
