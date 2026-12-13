import { describeJournalWrite } from '../lib/describe-journal-write';
import { IssuedInvoice } from '../type/konstructor-invoice.type';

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
        ...patch,
    }) as IssuedInvoice;

describe('describeJournalWrite', () => {
    it('новый номер', () => {
        expect(describeJournalWrite(null, invoice())).toContain(
            'новый счёт № 112-6813',
        );
    });

    it('пересборка: что поменялось', () => {
        const text = describeJournalWrite(
            invoice(),
            invoice({ sum: 61000, complectTitle: 'Гарант-Юрист' }),
        );
        expect(text).toContain('пересборка того же номера');
        expect(text).toContain('сумма 50432 → 61000');
        expect(text).toContain('комплект «Гарант-Офис» → «Гарант-Юрист»');
        expect(text).not.toContain('⚠');
    });

    it('пересборка оплаченного счёта на другую сумму — предупреждение', () => {
        const text = describeJournalWrite(
            invoice({ status: 'paid', paidSum: 50432 }),
            invoice({ status: 'paid', paidSum: 50432, sum: 61000 }),
        );
        expect(text).toContain('⚠ счёт был оплачен на 50432');
        expect(text).toContain('отметка об оплате сохранена');
    });
});
