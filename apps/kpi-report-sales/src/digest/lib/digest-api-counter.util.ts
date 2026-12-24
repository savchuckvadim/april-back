/**
 * Счёт обращений к Битриксу для строки замера «[digest]»: обёртка api
 * портала считает одиночные вызовы и HTTP-запросы пачек (команды пачки
 * уходят кусками по 50 — как у `callBatchWithConcurrency`). Поведение api
 * не меняется: те же вызовы того же инстанса.
 */
import type { ListElementsApi } from './digest-page-loader';

/** Команд в одном HTTP-запросе пачки Битрикса. */
export const KPI_DIGEST_BATCH_COMMANDS_PER_REQUEST = 50;

/** Обращения к Битриксу за сборку. */
export interface DigestApiRequests {
    requests: number;
}

/** api с тем же поведением и счётчик его обращений. */
export function countingApi(api: ListElementsApi): {
    api: ListElementsApi;
    counter: DigestApiRequests;
} {
    const counter: DigestApiRequests = { requests: 0 };
    let queued = 0;
    const counted: ListElementsApi = {
        call: (...args: Parameters<ListElementsApi['call']>) => {
            counter.requests += 1;
            return api.call(...args);
        },
        addCmdBatch: (...args: Parameters<ListElementsApi['addCmdBatch']>) => {
            queued += 1;
            return api.addCmdBatch(...args);
        },
        callBatchWithConcurrency: (
            ...args: Parameters<ListElementsApi['callBatchWithConcurrency']>
        ) => {
            counter.requests += Math.ceil(
                queued / KPI_DIGEST_BATCH_COMMANDS_PER_REQUEST,
            );
            queued = 0;
            return api.callBatchWithConcurrency(...args);
        },
    };
    return { api: counted, counter };
}
