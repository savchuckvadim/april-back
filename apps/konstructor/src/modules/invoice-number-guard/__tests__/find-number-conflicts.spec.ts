import type { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { planInvoiceMetas } from '@app/konstructor/offer-word/lib/invoice-plan.util';
import { selectInvoiceSets } from '@app/konstructor/offer-word/lib/invoice-sets.util';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import { findNumberConflicts } from '../lib/find-number-conflicts';

const set = (name: string, sum: number) => ({
    id: 0,
    rows: {
        garant: [
            {
                name,
                complect: { type: 'prof', number: 1 },
                price: { quantity: 4, sum },
            },
        ],
    },
    total: [{ price: { sum } }],
});

const request = (
    invoice: Partial<InvoiceBuildRequest['invoice']>,
    alternatives = 1,
): InvoiceBuildRequest =>
    ({
        domain: 'april-garant.bitrix24.ru',
        userId: 1,
        providerId: 3,
        clientType: 'org_state',
        contractType: 'service',
        supply: { name: 'Интернет 2 ОД' },
        recipient: { inn: '7708450296', companyName: 'test' },
        sets: {
            general: [set('Гарант-Офис', 50432)],
            alternative: Array.from({ length: alternatives }, () =>
                set('Гарант-Юрист', 61000),
            ),
        },
        invoice: { invoiceNumber: '112-6813', ...invoice },
    }) as unknown as InvoiceBuildRequest;

describe('план счетов генерации', () => {
    it('общий набор, затем наборы для сравнения; номера N, N-1', () => {
        const planned = planInvoiceMetas(
            request({ needGeneralInvoice: true, needManyInvoices: true }),
        );
        expect(planned.map(entry => entry.meta.number)).toEqual([
            '112-6813',
            '112-6813-1',
        ]);
        expect(planned.map(entry => entry.position)).toEqual([0, 1]);
    });

    it('без флага «счёт на каждый» наборы для сравнения не берутся', () => {
        expect(
            selectInvoiceSets(
                request({ needGeneralInvoice: true, needManyInvoices: false }),
            ),
        ).toEqual([{ setKind: 'general', setIndex: 0 }]);
    });

    it('сдвиг нумерации продолжает номера прежних вызовов', () => {
        const planned = planInvoiceMetas(
            request({ needGeneralInvoice: true, needManyInvoices: false }),
            2,
        );
        expect(planned[0].meta.number).toBe('112-6813-2');
    });
});

describe('findNumberConflicts', () => {
    const planned = planInvoiceMetas(
        request({ needGeneralInvoice: true, needManyInvoices: false }),
    );
    const versionOf = (meta: (typeof planned)[number]['meta'], patch = {}) =>
        ({
            ...meta,
            fingerprint: null,
            version: 1,
            ...patch,
        }) as unknown as IssuedInvoice;

    it('номера в журнале нет — конфликта нет', async () => {
        await expect(
            findNumberConflicts('112-6813', planned, () => Promise.resolve([])),
        ).resolves.toEqual([]);
    });

    it('под номером тот же состав — повтор, конфликта нет', async () => {
        await expect(
            findNumberConflicts('112-6813', planned, () =>
                Promise.resolve([versionOf(planned[0].meta)]),
            ),
        ).resolves.toEqual([]);
    });

    it('под номером другой состав — конфликт', async () => {
        const conflicts = await findNumberConflicts('112-6813', planned, () =>
            Promise.resolve([
                versionOf(planned[0].meta, {
                    sum: 39292,
                    complectTitle: 'Гарант-Бухгалтер',
                }),
            ]),
        );
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0].number).toBe('112-6813');
        expect(conflicts[0].issued).toContain('Гарант-Бухгалтер');
    });
});
