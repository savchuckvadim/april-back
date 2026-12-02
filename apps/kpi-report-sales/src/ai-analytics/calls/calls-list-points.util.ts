/**
 * Статусы пунктов методики в выборке периода раздела «Разборы звонков»:
 * плотная запись — по символу на код пункта, чтобы строка звонка в кэше
 * не несла десятки пар «код — статус». Чистые функции без DI.
 *
 * Вид пункта в разборе (правка ревью 02.12.2026) — регистр символа:
 * строчная — проверка, заглавная — ошибка. Статус хранится по коду, а вид
 * список берёт из текущей методики: вид разбора и методики не совпал —
 * пункт читается как «не проверялся», старое «выполнен» проверки не
 * превращается в «ошибка была».
 */
import type {
    AnalyticsCallLiteRow,
    AnalyticsLitePoint,
} from '@lib/call-lib/call-report-analytics/types/analytics-lite.types';
import {
    CHECKPOINT_KIND_DEFAULT,
    type CheckpointKind,
    type CheckpointStatus,
} from '@lib/call-lib/call-report/methodology/methodology.types';

/** Пункт у звонка не проверялся. */
const NOT_CHECKED = '-';
/**
 * Вердикт пункта оспорен (проверка вердиктов методики): в фильтрах и
 * плашках строки — как «не проверялся», ни выполненным, ни пропущенным
 * не считается.
 */
const DISPUTED = 's';

/** Символ записи по статусу пункта-проверки: тип Record не даёт забыть новый статус. */
const SYMBOL_BY_STATUS: Record<CheckpointStatus, string> = {
    done: 'd',
    missed: 'm',
    not_applicable: 'n',
};

const STATUS_BY_SYMBOL: ReadonlyMap<string, CheckpointStatus> = new Map(
    (Object.entries(SYMBOL_BY_STATUS) as [CheckpointStatus, string][]).map(
        ([status, symbol]): [string, CheckpointStatus] => [symbol, status],
    ),
);

/** Символ пункта: спорный — свой, у ошибки — заглавный. */
const symbolOf = (point: AnalyticsLitePoint): string => {
    if (point.disputed === true) return DISPUTED;
    return point.kind === 'error'
        ? SYMBOL_BY_STATUS[point.status].toUpperCase()
        : SYMBOL_BY_STATUS[point.status];
};

/** Коды пунктов методики, встретившиеся в звонках, по алфавиту и без повторов. */
export function collectPointCodes(
    rows: readonly Pick<AnalyticsCallLiteRow, 'methodology'>[],
): string[] {
    const codes = new Set<string>();
    for (const row of rows) {
        for (const point of row.methodology?.points ?? []) {
            codes.add(point.code);
        }
    }
    return [...codes].sort();
}

/**
 * Статусы пунктов звонка одной строкой: символ на каждый код из `codes`
 * (та же позиция). Пункта нет у звонка (или методики нет) — «-»; спорный
 * пункт — свой символ, который читается как «не проверялся».
 */
export function encodePoints(
    points: readonly AnalyticsLitePoint[] | undefined,
    codes: readonly string[],
): string {
    const symbolByCode = new Map(
        (points ?? []).map((point): [string, string] => [
            point.code,
            symbolOf(point),
        ]),
    );
    return codes.map(code => symbolByCode.get(code) ?? NOT_CHECKED).join('');
}

/**
 * Статус пункта на позиции `index` записи; null — пункт не проверялся,
 * спорный вердикт (проверка методики), позиции нет (индекса нет, запись
 * короче) или вид пункта в разборе не совпал с видом `kind` в текущей
 * методике (по умолчанию — проверка).
 */
export function pointStatusAt(
    encoded: string,
    index: number,
    kind: CheckpointKind = CHECKPOINT_KIND_DEFAULT,
): CheckpointStatus | null {
    if (!Number.isInteger(index) || index < 0 || index >= encoded.length) {
        return null;
    }
    const symbol = encoded.charAt(index);
    const status = STATUS_BY_SYMBOL.get(symbol.toLowerCase()) ?? null;
    if (status === null) return null;
    const stored: CheckpointKind =
        symbol === symbol.toLowerCase() ? 'check' : 'error';
    return stored === kind ? status : null;
}

/** Код пункта → позиция в записи (позиция кода в `codes`). */
export function pointIndexMap(
    codes: readonly string[],
): ReadonlyMap<string, number> {
    return new Map(codes.map((code, index): [string, number] => [code, index]));
}
