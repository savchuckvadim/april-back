import { isCallCutShort } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
import { CALL_REPORT_OUTCOME_CONNECTION_LOST } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import { isNextStepUnknownBy } from '../next-step-known';
import type { OwnerReportCall, OwnerShare } from './owner-report.types';

/**
 * Доля отчёта собственнику: числитель, знаменатель и процент. Правило
 * владельца 06.11.2026 — число показывается при любом n > 0 (с n рядом),
 * null только при пустом знаменателе. Проценты не округляются — округляет
 * слой подачи.
 */
export function shareOf(successes: number, n: number): OwnerShare {
    return {
        successes,
        n,
        pct: n > 0 ? (successes / n) * 100 : null,
    };
}

/** Доля элементов, прошедших предикат, среди тех, где он применим (не null). */
export function shareWhere<T>(
    items: readonly T[],
    applies: (item: T) => boolean | null,
): OwnerShare {
    let n = 0;
    let successes = 0;
    for (const item of items) {
        const verdict = applies(item);
        if (verdict === null) continue;
        n += 1;
        if (verdict) successes += 1;
    }
    return shareOf(successes, n);
}

/** Сумма значений по ключам; отсутствующие ключи — 0, ключ null не считается. */
export function countBy<T, K extends string>(
    items: readonly T[],
    keys: readonly K[],
    keyOf: (item: T) => K | null,
): Record<K, number> {
    const counts = Object.fromEntries(keys.map(key => [key, 0])) as Record<
        K,
        number
    >;
    for (const item of items) {
        const key = keyOf(item);
        if (key !== null) counts[key] += 1;
    }
    return counts;
}

/**
 * Шаг вперёд среди разговоров с размеченным исходом: знаменатель — только
 * они, неразмеченные не превращаются в «не продвинут».
 */
export function advancedShare(calls: readonly OwnerReportCall[]): OwnerShare {
    return shareWhere(calls, call => call.advanced);
}

/**
 * Исход «связь прервалась»: разговор по существу шёл, но итога у него нет —
 * в базу долей исходов он не входит (иначе сумма долей не даёт 100 %, а
 * оборванный разговор читается как «без решения»).
 */
export const isConnectionLostCall = (
    call: Pick<OwnerReportCall, 'outcome'>,
): boolean => call.outcome === CALL_REPORT_OUTCOME_CONNECTION_LOST;

/**
 * Шаг с датой для доли «шаг с датой»: прерванный разговор (обрыв связи —
 * исход или сбой — либо клиент закончил по своим обстоятельствам) без даты
 * шага — «неизвестно» (null), в долю не входит (правило — next-step-known).
 * `endedBy` у строки может отсутствовать — старые свёртки его не несут.
 */
export const nextStepDatedOf = (
    call: Pick<OwnerReportCall, 'outcome' | 'issues' | 'nextStepDated'> &
        Partial<Pick<OwnerReportCall, 'endedBy'>>,
): boolean | null => {
    const cutShort = isCallCutShort({
        outcome: call.outcome,
        issues: call.issues?.map(code => ({ code })) ?? null,
        endedBy: call.endedBy ?? null,
    });

    return isNextStepUnknownBy(cutShort, call.nextStepDated)
        ? null
        : call.nextStepDated;
};

/** Разговоры с размеченным исходом, включая «связь прервалась». */
export const withOutcomeOf = (
    calls: readonly OwnerReportCall[],
): OwnerReportCall[] => calls.filter(call => call.outcome !== null);

/** Разговоры, где ЛПР точно или возможно был на линии (не секретарь). */
export function talkedOf(calls: readonly OwnerReportCall[]): OwnerReportCall[] {
    return calls.filter(call => call.contactReached !== false);
}

/** Первые `limit` id в порядке появления, без повторов. */
export function firstIds(ids: readonly string[], limit: number): string[] {
    return [...new Set(ids)].slice(0, limit);
}
