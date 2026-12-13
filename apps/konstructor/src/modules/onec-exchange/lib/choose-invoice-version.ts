import {
    IssuedInvoice,
    roundMoney,
    sameMoney,
} from '@app/konstructor/modules/konstructor-invoice';
import type { PaymentRef } from './payment-refs';

/** Чем кончился выбор версии счёта для одной ссылки платежа. */
export type VersionChoice =
    | {
          readonly kind: 'match';
          readonly invoice: IssuedInvoice;
          /** Сколько положить на счёт. */
          readonly sum: number;
          /** Сумма меньше остатка счёта: частичная оплата. */
          readonly partial: boolean;
          /** Сумма больше остатка: на сколько переплатили. */
          readonly overpaid: number;
          readonly note: string;
      }
    | {
          readonly kind: 'ambiguous';
          readonly candidates: readonly IssuedInvoice[];
          readonly note: string;
      }
    | { readonly kind: 'none'; readonly note: string };

const isoDay = (value: Date): string => value.toISOString().slice(0, 10);

const describeVersion = (invoice: IssuedInvoice, remaining: number): string =>
    `v${invoice.version} (${invoice.complectTitle ?? '—'}, сумма ${invoice.sum}, остаток ${remaining}, ${invoice.status})`;

/**
 * Выбор версии счёта по ссылке платежа. \`remainingOf\` — сколько по версии
 * ещё не оплачено, без долей этого же платежа (перепроведение распределяет
 * его заново).
 *
 * 1. Остаток ровно одной версии равен сумме (допуск копейка) — она.
 * 2. Таких несколько — решает дата счёта 1С = дата выдачи; иначе спор.
 * 3. Версия одна, сумма другая — она же: меньше остатка — частичная оплата,
 *    больше — переплата.
 * 4. Версий несколько, сумма ни с одной не совпала — спор.
 * Сумма неизвестна (несколько номеров в назначении): подходит только
 * единственная версия, на неё идёт её остаток.
 */
export const chooseInvoiceVersion = (
    ref: PaymentRef,
    candidates: readonly IssuedInvoice[],
    remainingOf: (invoice: IssuedInvoice) => number,
): VersionChoice => {
    if (!candidates.length) {
        return { kind: 'none', note: `№ ${ref.number}: в журнале нет` };
    }
    const listed = candidates
        .map(invoice => describeVersion(invoice, remainingOf(invoice)))
        .join('; ');

    if (ref.sum === null) {
        if (candidates.length === 1) {
            const [invoice] = candidates;
            const remaining = roundMoney(remainingOf(invoice));
            return {
                kind: 'match',
                invoice,
                sum: remaining,
                partial: false,
                overpaid: 0,
                note: `№ ${ref.number}: версия одна, сумма по счёту не пришла — кладём остаток ${remaining}`,
            };
        }
        return {
            kind: 'ambiguous',
            candidates,
            note: `№ ${ref.number}: версий ${candidates.length}, сумма по счёту не пришла — ${listed}`,
        };
    }

    const sum = roundMoney(ref.sum);
    const exact = candidates.filter(invoice =>
        sameMoney(remainingOf(invoice), sum),
    );
    if (exact.length === 1) {
        return {
            kind: 'match',
            invoice: exact[0],
            sum,
            partial: false,
            overpaid: 0,
            note: `№ ${ref.number}: сумма ${sum} совпала с остатком v${exact[0].version}${candidates.length > 1 ? ` (из ${candidates.length} версий)` : ''}`,
        };
    }
    if (exact.length > 1) {
        const byDate = ref.date
            ? exact.filter(invoice => isoDay(invoice.issuedAt) === ref.date)
            : [];
        if (byDate.length === 1) {
            return {
                kind: 'match',
                invoice: byDate[0],
                sum,
                partial: false,
                overpaid: 0,
                note: `№ ${ref.number}: сумма ${sum} у ${exact.length} версий, по дате счёта ${ref.date} — v${byDate[0].version}`,
            };
        }
        return {
            kind: 'ambiguous',
            candidates: exact,
            note: `№ ${ref.number}: сумма ${sum} совпала с ${exact.length} версиями${ref.date ? `, дата ${ref.date} не помогла` : ''} — ${listed}`,
        };
    }
    if (candidates.length === 1) {
        const [invoice] = candidates;
        const remaining = roundMoney(remainingOf(invoice));
        const overpaid = roundMoney(sum - remaining);
        return {
            kind: 'match',
            invoice,
            sum,
            partial: sum < remaining,
            overpaid: overpaid > 0 ? overpaid : 0,
            note:
                sum < remaining
                    ? `№ ${ref.number}: версия одна, ${sum} из остатка ${remaining} — частичная оплата`
                    : `№ ${ref.number}: версия одна, ${sum} при остатке ${remaining} — переплата ${overpaid}`,
        };
    }
    return {
        kind: 'ambiguous',
        candidates,
        note: `№ ${ref.number}: сумма ${sum} не совпала ни с одной из ${candidates.length} версий — ${listed}`,
    };
};
