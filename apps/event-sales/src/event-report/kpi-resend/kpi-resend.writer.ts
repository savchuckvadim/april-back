import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { KpiListRowPlan } from '../../shared/kpi-list-flow/services/kpi-list-row.planner';
import { findBatchResult } from '../../shared/bitrix/prepare-batch-results.util';
import { REPORT_BATCH_STRICT } from '../lib/event-report-batch';
import { KPI_RESEND_MESSAGE, KpiResendError } from './kpi-resend.error';

/** Итог одной строки: номер созданного элемента или причина отказа. */
export interface KpiResendWriteOutcome {
    elementId: number | null;
    error: string | null;
}

const batchErrorOf = (
    results: IBitrixBatchResponseResult[],
    cmd: string,
): string | null => {
    for (const chunk of results) {
        const errors = chunk?.result_error;
        if (!errors || Array.isArray(errors)) continue;
        const error = errors[cmd];
        if (error) return error.error_description || error.error || null;
    }
    return null;
};

/**
 * Запись строк «Дослать KPI» одной строгой пачкой в ТОТ ЖЕ инстанс
 * Битрикса, который читал контекст и проверял коды: упавший чанк —
 * KpiResendError «часть могла сохраниться», а не молчаливый пропуск.
 * Только `lists.element.add` с кодом от операции — второй элемент с тем
 * же кодом Битрикс отклонит сам (строка уйдёт в «отклонено»).
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiResendWriter {
    constructor(private readonly bitrix: BitrixService) {}

    async add(
        rows: readonly KpiListRowPlan[],
    ): Promise<KpiResendWriteOutcome[]> {
        if (!rows.length) return [];
        // Тип списка в команде: у финала код в KPI и истории одинаковый.
        const cmds = rows.map(row => {
            const cmd = `add_list_item_${row.listType}_${row.code}`;
            this.bitrix.batch.listItem.add(cmd, {
                IBLOCK_ID: String(row.list.bitrixId),
                ELEMENT_CODE: row.code,
                FIELDS: row.fields,
            });
            return cmd;
        });
        let results: IBitrixBatchResponseResult[];
        try {
            results = await this.bitrix.api.callBatchWithConcurrency(
                1,
                REPORT_BATCH_STRICT,
            );
        } catch (error) {
            throw new KpiResendError(
                KPI_RESEND_MESSAGE.write,
                error instanceof Error ? error.message : String(error),
            );
        }
        return cmds.map(cmd => {
            const id = Number(findBatchResult<unknown>(results, cmd));
            return Number.isFinite(id) && id > 0
                ? { elementId: id, error: null }
                : {
                      elementId: null,
                      error:
                          batchErrorOf(results, cmd) ??
                          'Битрикс не вернул номер строки',
                  };
        });
    }
}
