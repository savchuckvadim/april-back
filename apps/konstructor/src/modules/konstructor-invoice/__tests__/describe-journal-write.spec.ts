import { describeJournalWrite } from '../lib/describe-journal-write';
import {
    IssuedInvoice,
    JOURNAL_WRITE_OUTCOME,
} from '../type/konstructor-invoice.type';

const invoice = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice =>
    ({
        id: 'inv-1',
        portalId: 1,
        domain: 'april-garant.bitrix24.ru',
        providerRqId: 5,
        number: '112-6813',
        dealId: 37898,
        clientInn: '262900156801',
        sum: 50432,
        complectTitle: 'Гарант-Офис',
        supplyTitle: 'Интернет 2 ОД',
        setKind: 'general',
        setIndex: 0,
        status: 'issued',
        paidAt: null,
        paidSum: null,
        version: 1,
        supersededAt: null,

        diskFileId: null,

        cancelledAt: null,

        cancelledByUserId: null,
        fingerprint: 'f1',
        ...patch,
    }) as IssuedInvoice;

describe('describeJournalWrite', () => {
    it('новый номер', () => {
        expect(
            describeJournalWrite({
                invoice: invoice(),
                outcome: JOURNAL_WRITE_OUTCOME.created,
                previous: [],
            }),
        ).toContain('новый счёт № 112-6813');
    });

    it('тот же состав: новой версии нет', () => {
        expect(
            describeJournalWrite({
                invoice: invoice(),
                outcome: JOURNAL_WRITE_OUTCOME.same,
                previous: [],
            }),
        ).toContain('тот же состав, новой версии нет');
    });

    it('новая версия: что поменялось и что стало с прежними', () => {
        const text = describeJournalWrite({
            invoice: invoice({
                id: 'inv-2',
                version: 2,
                sum: 39292,
                complectTitle: 'Гарант-Бухгалтер',
            }),
            outcome: JOURNAL_WRITE_OUTCOME.version,
            previous: [invoice()],
        });
        expect(text).toContain('новая версия v2');
        expect(text).toContain('сумма 50432 → 39292');
        expect(text).toContain('комплект «Гарант-Офис» → «Гарант-Бухгалтер»');
        expect(text).toContain('прежние версии помечены заменёнными');
        expect(text).not.toContain('⚠');
    });

    it('у номера уже есть оплаченная версия — предупреждение', () => {
        const text = describeJournalWrite({
            invoice: invoice({ id: 'inv-2', version: 2, sum: 61000 }),
            outcome: JOURNAL_WRITE_OUTCOME.version,
            previous: [invoice({ status: 'paid', paidSum: 50432 })],
        });
        expect(text).toContain('⚠ у номера уже есть оплаченные версии (v1)');
    });
});
