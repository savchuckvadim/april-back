import { selectInvoiceSets } from '../lib/invoice-sets.util';
import type { InvoiceBuildRequest } from '../types/invoice-build-request.type';

type SetsInput = Pick<InvoiceBuildRequest, 'sets' | 'invoice' | 'alternativeIndexes'>;

const set = (id: number) => ({ id }) as unknown as InvoiceBuildRequest['sets']['general'][number];

const input = (over: Partial<SetsInput> = {}): SetsInput =>
    ({
        sets: { general: [set(1)], alternative: [set(1), set(2), set(3)] },
        invoice: { needGeneralInvoice: true, needManyInvoices: true },
        ...over,
    }) as SetsInput;

describe('selectInvoiceSets', () => {
    it('без alternativeIndexes — общий и все наборы для сравнения, как у КП', () => {
        expect(selectInvoiceSets(input())).toEqual([
            { setKind: 'general', setIndex: 0 },
            { setKind: 'alternative', setIndex: 0 },
            { setKind: 'alternative', setIndex: 1 },
            { setKind: 'alternative', setIndex: 2 },
        ]);
    });

    it('alternativeIndexes оставляет только отмеченные наборы с исходным индексом', () => {
        expect(selectInvoiceSets(input({ alternativeIndexes: [1] }))).toEqual([
            { setKind: 'general', setIndex: 0 },
            { setKind: 'alternative', setIndex: 1 },
        ]);
    });

    it('пустой alternativeIndexes — ни одного набора для сравнения', () => {
        expect(selectInvoiceSets(input({ alternativeIndexes: [] }))).toEqual([
            { setKind: 'general', setIndex: 0 },
        ]);
    });

    it('без needManyInvoices alternativeIndexes не действует', () => {
        expect(
            selectInvoiceSets(
                input({
                    alternativeIndexes: [2],
                    invoice: { needGeneralInvoice: true, needManyInvoices: false } as SetsInput['invoice'],
                }),
            ),
        ).toEqual([{ setKind: 'general', setIndex: 0 }]);
    });
});
