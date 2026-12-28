import { BitrixService } from '@/modules/bitrix';
import { runAsPatientRead } from '@lib/core/call-context';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { ColdHookBatchGroupBuffer } from '../../cold-hook/services/batch/cold-hook-batch-group-buffer';
import { EVENT_FLOW_READ_PAUSES_MS } from '../constants/event-flow.const';
import {
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from './event-report-bitrix.error';
import { findBatchRollback } from './event-report-batch-rollback';

/**
 * Строгий режим ядра отчёта: упавший HTTP-чанк — исключение, а не
 * «Skipping failed batch» с молчаливым успехом. garantservisvoronezh
 * 04.12.2026, задача 828507: портал дважды ответил 500 на основную пачку,
 * операция получила `done`, и повторную отправку отклонила защита от дублей.
 */
export const REPORT_BATCH_STRICT = { strict: true } as const;

/**
 * Основная пачка записи отчёта: буфер, в который KPI кладёт свою группу, и
 * отправка всего накопленного cmdBatch.
 *
 * Не @Injectable: живёт один вызов use-case'а рядом со своим инстансом
 * Битрикса — команды копятся и уходят в одном и том же инстансе.
 */
export class EventReportBatch {
    /** Буфер KPI — строгий: его flush уносит весь cmdBatch отчёта. */
    readonly buffer: ColdHookBatchGroupBuffer;

    constructor(private readonly bitrix: BitrixService) {
        this.buffer = new ColdHookBatchGroupBuffer(bitrix, REPORT_BATCH_STRICT);
    }

    /**
     * Отправляет пачку; ответ = флаши буфера + хвостовой вызов.
     *
     * Источников ответа два, и каждый в бою бывает единственным: cmdBatch
     * ОДИН на инстанс Битрикса, `buffer.flush()` шлёт его целиком (вместе с
     * командами, которые flow-сервисы положили напрямую, в том числе
     * `add_task`), и хвостовой вызов тогда работает на пустой очереди. Буфер
     * пуст (KPI-команд нет) — flush no-op, и весь cmdBatch уходит хвостом.
     * Поэтому строгие ОБА (см. event-report-use-case-batch-seam.spec).
     *
     * @throws EventReportBitrixError (запись) — Битрикс не выполнил чанк
     *   (часть команд он мог успеть выполнить) либо откатил его из-за ошибки
     *   базы в одной из команд (см. findBatchRollback).
     */
    async send(): Promise<IBitrixBatchResponseResult[]> {
        // Сборка группы к Битриксу не обращается: буфер до неё пуст, поводу
        // для flush (переполнению 50-чанка) взяться неоткуда.
        await this.buffer.endGroup();
        try {
            await this.buffer.flush();
            const tail = await this.bitrix.api.callBatchWithConcurrency(
                1,
                REPORT_BATCH_STRICT,
            );
            const results = [...this.buffer.getResults(), ...tail];
            // Ошибка базы в одной команде откатывает записи всего чанка, хотя
            // id в ответе выданы: «принятый» отчёт оказался бы пустым
            // (garantservisvoronezh, сделка 143623, 15 и 17.12.2026).
            const rollback = findBatchRollback(results);
            if (rollback) {
                throw new Error(
                    `Битрикс откатил записи пачки: команда ${rollback.cmd} — ${rollback.text}`,
                );
            }
            return results;
        } catch (error) {
            throw new EventReportBitrixError(
                EVENT_REPORT_BITRIX_STAGE.write,
                error,
            );
        }
    }
}

/**
 * Чтение карточек перед записью — строго: молча пропущенный чанк дал бы
 * пустой контекст (ни компании, ни сделок), и запись пошла бы по нему —
 * вплоть до второй «ОП Основная» у клиента. Всплеск 500 чтение
 * пережидает дольше обычного (EVENT_FLOW_READ_PAUSES_MS).
 *
 * @throws EventReportBitrixError (чтение) — в Битрикс ещё ничего не записано.
 */
export const readReportContextBatch = async (
    bitrix: BitrixService,
): Promise<IBitrixBatchResponseResult[]> => {
    try {
        return await runAsPatientRead(EVENT_FLOW_READ_PAUSES_MS, () =>
            bitrix.api.callBatchWithConcurrency(1, REPORT_BATCH_STRICT),
        );
    } catch (error) {
        throw new EventReportBitrixError(EVENT_REPORT_BITRIX_STAGE.read, error);
    }
};
