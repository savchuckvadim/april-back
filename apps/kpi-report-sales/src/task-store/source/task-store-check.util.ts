/**
 * Сверка «Битрикс против базы» в режиме shadow (чистые функции): по
 * сотрудникам — числа или состав задач; сотрудников, у кого Битрикс упёрся
 * в предохранитель страниц, не сравниваем. Строка журнала —
 * `[task-store check] <домен> <потребитель> <период>: совпало N,
 * расхождений M, пример: сотрудник 123 — Битрикс 45 → база 47`.
 */
import { KPI_TASK_STORE_CHECK_LOG_TAG } from '@lib/kpi-task-store';
import { KPI_TASK_STORE_CHECK_SAMPLE_IDS } from './task-store-source.const';
import type {
    KpiTaskStoreCheck,
    KpiTaskStoreCheckSample,
    KpiTaskStoreNoCheck,
} from './task-store-source.types';

/** Что и по кому сравнивать. */
export interface KpiTaskStoreCheckScope {
    /** Сотрудники сравнения (у кого нет числа — 0). */
    userIds: readonly (string | number)[];
    /** Битрикс упёрся в предохранитель — не сравниваем. */
    skipUserIds?: readonly (string | number)[];
}

const emptyCheck = (): KpiTaskStoreCheck => ({
    matched: 0,
    mismatched: 0,
    skipped: 0,
    sample: null,
});

/** Каждого сотрудника один раз, строкой; пропуск — отдельно. */
function scopeUsers(scope: KpiTaskStoreCheckScope): {
    users: string[];
    skip: Set<string>;
} {
    return {
        users: [...new Set(scope.userIds.map(String))],
        skip: new Set((scope.skipUserIds ?? []).map(String)),
    };
}

/** Сверка чисел «сотрудник → число». */
export function compareTaskStoreCounts(
    bitrix: ReadonlyMap<string, number>,
    store: ReadonlyMap<string, number>,
    scope: KpiTaskStoreCheckScope,
): KpiTaskStoreCheck {
    const { users, skip } = scopeUsers(scope);
    const check = emptyCheck();
    for (const userId of users) {
        if (skip.has(userId)) {
            check.skipped += 1;
            continue;
        }
        const left = bitrix.get(userId) ?? 0;
        const right = store.get(userId) ?? 0;
        if (left === right) {
            check.matched += 1;
            continue;
        }
        check.mismatched += 1;
        check.sample ??= { userId, bitrix: left, store: right };
    }
    return check;
}

/** Сверка состава «сотрудник → номера задач» (кандидаты дня дайджеста). */
export function compareTaskStoreIds(
    bitrix: ReadonlyMap<string, readonly number[]>,
    store: ReadonlyMap<string, readonly number[]>,
    scope: KpiTaskStoreCheckScope,
): KpiTaskStoreCheck {
    const { users, skip } = scopeUsers(scope);
    const check = emptyCheck();
    for (const userId of users) {
        if (skip.has(userId)) {
            check.skipped += 1;
            continue;
        }
        const left = new Set(bitrix.get(userId) ?? []);
        const right = new Set(store.get(userId) ?? []);
        const different = [
            ...[...left].filter(id => !right.has(id)),
            ...[...right].filter(id => !left.has(id)),
        ].sort((a, b) => a - b);
        if (!different.length) {
            check.matched += 1;
            continue;
        }
        check.mismatched += 1;
        check.sample ??= {
            userId,
            bitrix: left.size,
            store: right.size,
            differentIds: different.slice(0, KPI_TASK_STORE_CHECK_SAMPLE_IDS),
        };
    }
    return check;
}

const sampleText = (sample: KpiTaskStoreCheckSample): string =>
    `сотрудник ${sample.userId} — Битрикс ${sample.bitrix} → база ${sample.store}` +
    (sample.differentIds?.length
        ? ` (не совпали задачи ${sample.differentIds.join(', ')})`
        : '');

/** Заголовок строки сверки: портал, потребитель, период. */
export interface KpiTaskStoreCheckHead {
    domain: string;
    consumer: string;
    period: string;
}

const checkHead = (head: KpiTaskStoreCheckHead): string =>
    `${KPI_TASK_STORE_CHECK_LOG_TAG} ${head.domain} ${head.consumer} ${head.period}`;

/** Сверки нет: число Битрикса не живое (кэш закрытых месяцев) — с причиной. */
export function formatTaskStoreNoCheckLine(
    head: KpiTaskStoreCheckHead,
    noCheck: KpiTaskStoreNoCheck,
): string {
    return `${checkHead(head)}: сверки нет — ${noCheck.unchecked}`;
}

/** Строка сверки; `freshness` — на какой момент база (журнал читают люди). */
export function formatTaskStoreCheckLine(
    head: KpiTaskStoreCheckHead,
    check: KpiTaskStoreCheck,
    freshness: string,
): string {
    return (
        `${checkHead(head)}: ` +
        `совпало ${check.matched}, расхождений ${check.mismatched}` +
        (check.sample ? `, пример: ${sampleText(check.sample)}` : '') +
        (check.skipped
            ? `, не сравнивали ${check.skipped} (Битрикс упёрся в предохранитель)`
            : '') +
        `; ${freshness}`
    );
}
