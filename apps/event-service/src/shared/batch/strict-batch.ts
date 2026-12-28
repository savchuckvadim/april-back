import { BitrixService } from '@/modules/bitrix';
import {
    IBitrixBatchError,
    IBitrixBatchResponseResult,
} from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { BITRIX_OPERATION_TIME_LIMIT } from '@lib/bitrix/core/base/bitrix-response.util';

/** Команда пачки, на которую Битрикс ответил ошибкой. */
export interface BatchCommandFailure {
    /** Ключ команды. */
    cmd: string;
    /** Код ошибки Битрикса, например `ERROR_ELEMENT_ALREADY_EXISTS`. */
    code: string;
    /** Текст для журнала и Telegram: код и описание. */
    text: string;
}

/** Ответы команд: что выполнено и что упало. */
export interface BatchReport {
    /** Выполненные команды: ключ → ответ. */
    results: ReadonlyMap<string, unknown>;
    failures: readonly BatchCommandFailure[];
}

/** Ответ одной отправки. */
export interface BatchOutcome extends BatchReport {
    /**
     * Команды, чьи записи отменила ошибка базы у СОСЕДНЕЙ команды: Битрикс
     * откатывает всю часть пачки, хотя id в ответе выданы (сделка 143623 на
     * garantservisvoronezh, 17.12.2026). В `results` их нет.
     */
    rolledBack: readonly string[];
}

/** Запись, которая не зависит от соседних команд пачки. */
export interface BatchCommand {
    cmd: string;
    /** Кладёт команду в очередь того инстанса, которым уйдёт пачка. */
    queue: () => void;
}

const ROLLBACK_ERROR = /SQL query error|Row size too large/i;

const toFailure = (
    cmd: string,
    error: IBitrixBatchError | string | null,
): BatchCommandFailure => {
    if (typeof error === 'string') return { cmd, code: error, text: error };
    const code = error?.error || 'ERROR';
    const description = error?.error_description;
    return { cmd, code, text: description ? `${code}: ${description}` : code };
};

/** Склеивает ответы частей пачки: что выполнено, что упало, что отменено. */
export const readBatchOutcome = (
    chunks: ReadonlyArray<Partial<IBitrixBatchResponseResult>>,
): BatchOutcome => {
    const results = new Map<string, unknown>();
    const failures: BatchCommandFailure[] = [];
    const rolledBack: string[] = [];
    for (const chunk of chunks) {
        // Без ошибок Битрикс отдаёт пустой массив, с ошибками — объект.
        const errors = Array.isArray(chunk.result_error)
            ? {}
            : (chunk.result_error ?? {});
        const failed = Object.entries(errors).map(([cmd, error]) =>
            toFailure(cmd, error),
        );
        failures.push(...failed);

        const done = Object.entries(
            (chunk.result ?? {}) as Record<string, unknown>,
        );
        if (failed.some(failure => ROLLBACK_ERROR.test(failure.text))) {
            rolledBack.push(...done.map(([cmd]) => cmd));
        } else {
            done.forEach(([cmd, value]) => results.set(cmd, value));
        }
    }
    return { results, failures, rolledBack };
};

/**
 * Отправляет команды, накопленные в ЭТОМ инстансе Битрикса. Недошедшая
 * пачка — исключение, а не тихий пропуск; ошибки отдельных команд — в ответе.
 */
export const sendStrictBatch = async (
    bitrix: BitrixService,
): Promise<BatchOutcome> =>
    readBatchOutcome(
        await bitrix.api.callBatchWithConcurrency(1, { strict: true }),
    );

/**
 * Чтение пачкой. Не прочитано хоть что-то — исключение: по неполным данным
 * нельзя ни считать, ни решать, что в Битриксе чего-то нет.
 */
export const readStrictBatch = async (
    bitrix: BitrixService,
): Promise<ReadonlyMap<string, unknown>> => {
    const { results, failures } = await sendStrictBatch(bitrix);
    if (failures.length) {
        const reasons = failures.map(({ cmd, text }) => `${cmd} — ${text}`);
        throw new Error(`Битрикс не отдал данные: ${reasons.join('; ')}`);
    }
    return results;
};

/** Метод был занят: Битрикс отказал, не выполняя команду. */
const isRefusedAsBusy = ({ code }: BatchCommandFailure): boolean =>
    code === BITRIX_OPERATION_TIME_LIMIT;

/**
 * Независимые записи одной пачкой: одна негодная не задерживает остальные.
 * Что Битрикс не записал не по вине самой команды, уходит ещё раз по одной:
 *  - отменённое из-за ошибки базы у соседа;
 *  - отказ занятого метода — сброс лимита ядро ждёт только для пачки, где
 *    отказано всем командам.
 */
export const sendIndependentBatch = async (
    bitrix: BitrixService,
    commands: readonly BatchCommand[],
): Promise<BatchReport> => {
    const results = new Map<string, unknown>();
    const send = async (
        batch: readonly BatchCommand[],
    ): Promise<BatchOutcome> => {
        batch.forEach(command => command.queue());
        const outcome = await sendStrictBatch(bitrix);
        outcome.results.forEach((value, cmd) => results.set(cmd, value));
        return outcome;
    };

    if (!commands.length) return { results, failures: [] };
    const first = await send(commands);
    const failures = first.failures.filter(item => !isRefusedAsBusy(item));
    const again = new Set([
        ...first.rolledBack,
        ...first.failures.filter(isRefusedAsBusy).map(({ cmd }) => cmd),
    ]);
    for (const command of commands) {
        if (!again.has(command.cmd)) continue;
        failures.push(...(await send([command])).failures);
    }
    return { results, failures };
};
