import {
    INVOICE_STATUS,
    IssuedInvoice,
    JOURNAL_WRITE_OUTCOME,
    JournalWriteResult,
} from '../type/konstructor-invoice.type';
import { describeIssuedInvoice } from './describe-issued-invoice';

const paidText = (invoice: IssuedInvoice): string =>
    invoice.status === INVOICE_STATUS.paid ||
    invoice.status === INVOICE_STATUS.partial
        ? `${invoice.status === INVOICE_STATUS.paid ? 'оплачен' : 'оплачен частично'}${invoice.paidSum !== null ? ` на ${invoice.paidSum}` : ''}${invoice.paidAt ? ` ${invoice.paidAt.toISOString().slice(0, 10)}` : ''}`
        : invoice.status;

/** Чем версия отличается от прежней: сумма, сделка, комплект, поставка. */
const changesBetween = (
    previous: IssuedInvoice,
    current: IssuedInvoice,
): string[] =>
    [
        previous.dealId !== current.dealId
            ? `сделка ${previous.dealId} → ${current.dealId}`
            : null,
        previous.sum !== current.sum
            ? `сумма ${previous.sum} → ${current.sum}`
            : null,
        (previous.complectTitle ?? '') !== (current.complectTitle ?? '')
            ? `комплект «${previous.complectTitle ?? '—'}» → «${current.complectTitle ?? '—'}»`
            : null,
        (previous.supplyTitle ?? '') !== (current.supplyTitle ?? '')
            ? `поставка «${previous.supplyTitle ?? '—'}» → «${current.supplyTitle ?? '—'}»`
            : null,
    ].filter((change): change is string => change !== null);

/** Прежние версии номера одной строкой: версия, состав, статус. */
const describePrevious = (previous: readonly IssuedInvoice[]): string =>
    previous
        .map(
            invoice =>
                `v${invoice.version}: ${describeIssuedInvoice(invoice)}, ${paidText(invoice)}`,
        )
        .join('; ');

/**
 * Запись счёта в журнал для журнала обмена: новый номер, повтор того же
 * состава или новая версия номера. У новой версии видно, что поменялось
 * относительно последней, и какие версии номера уже есть (с оплатами).
 */
export const describeJournalWrite = (result: JournalWriteResult): string => {
    const { invoice, outcome, previous } = result;
    const head = `${describeIssuedInvoice(invoice)}, сделка ${invoice.dealId}, клиент ${invoice.clientInn ?? '—'}, статус ${paidText(invoice)}`;

    if (outcome === JOURNAL_WRITE_OUTCOME.created) {
        return `новый счёт ${head} (${invoice.id})`;
    }
    if (outcome === JOURNAL_WRITE_OUTCOME.same) {
        return (
            `тот же состав, новой версии нет: ${head} (v${invoice.version}, ${invoice.id})` +
            (previous.length
                ? `\nдругие версии номера: ${describePrevious(previous)}`
                : '')
        );
    }
    if (outcome === JOURNAL_WRITE_OUTCOME.restored) {
        return `тот же состав, аннулированный счёт возвращён в работу: ${head} (v${invoice.version}, ${invoice.id})`;
    }
    if (outcome === JOURNAL_WRITE_OUTCOME.taken) {
        return (
            `⚠ конфликт номера: № ${invoice.number} с тем же составом уже выдан по сделке ${invoice.dealId} (${invoice.id}), строка не перенесена, новый счёт в журнал не записан — разберите номер` +
            (previous.length
                ? `\nдругие версии номера: ${describePrevious(previous)}`
                : '')
        );
    }
    if (outcome === JOURNAL_WRITE_OUTCOME.conflict) {
        const deals = [
            ...new Set(
                previous
                    .filter(version => version.dealId !== invoice.dealId)
                    .map(version => version.dealId),
            ),
        ];
        return (
            `⚠ конфликт номера: № ${invoice.number} уже выдан по сделке ${deals.join(', ')}, записан отдельной строкой v${invoice.version}: ${head} (${invoice.id})` +
            `\nсчета другой сделки заменёнными не помечены, при оплате обе версии — кандидаты: ${describePrevious(previous)}`
        );
    }
    const [latest] = previous;
    const changes = latest ? changesBetween(latest, invoice) : [];
    const paidBefore = previous.filter(
        version =>
            version.status === INVOICE_STATUS.paid ||
            version.status === INVOICE_STATUS.partial,
    );
    return (
        `новая версия v${invoice.version} номера: ${head} (${invoice.id})` +
        `\nизменилось относительно v${latest?.version ?? '?'}: ${changes.length ? changes.join('; ') : 'строки счёта'}` +
        `\nпрежние версии помечены заменёнными: ${describePrevious(previous)}` +
        (paidBefore.length
            ? `\n⚠ у номера уже есть оплаченные версии (${paidBefore.map(version => `v${version.version}`).join(', ')}): их оплата сохранена`
            : '')
    );
};
