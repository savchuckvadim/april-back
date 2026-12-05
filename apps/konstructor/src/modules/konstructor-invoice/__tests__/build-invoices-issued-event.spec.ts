import 'reflect-metadata';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';
import {
    buildInvoicesIssuedEvent,
    InvoicesIssuedSource,
} from '../lib/build-invoices-issued-event';

/** Строка набора: только поля, которые читает журнал. */
const row = (
    name: string,
    quantity: number,
    sum: number,
    complectType?: string,
) => ({
    name,
    price: { quantity, sum },
    ...(complectType ? { complect: { type: complectType, number: 1 } } : {}),
});

const set = (rows: ReturnType<typeof row>[], total: number): ProductRowSetDto =>
    ({
        id: 0,
        show: true,
        rows: { garant: rows },
        total: [{ name: 'Итого', price: { quantity: 1, sum: total } }],
    }) as unknown as ProductRowSetDto;

const source = (
    patch: Partial<InvoicesIssuedSource> = {},
): InvoicesIssuedSource => ({
    domain: 'gsr.bitrix24.ru',
    dealId: '220625',
    userId: 7,
    providerId: 3,
    recipient: { inn: ' 7707083893 ', companyName: 'ООО «Ромашка»' },
    contractType: 'internet',
    supply: { name: 'Интернет 3 ОД' },
    sets: {
        general: [set([row('ГАРАНТ-Офис', 1, 45000, 'office')], 45000)],
        alternative: [
            set([row('ГАРАНТ-Юрист', 1, 30000, 'lawyer')], 30000),
            set([row('ГАРАНТ-Эксперт', 1, 60000, 'expert')], 60000),
        ],
    },
    variants: [{ variantSmartId: '512' }],
    ...patch,
});

const issuedAt = new Date('2026-12-05T09:00:00Z');

describe('buildInvoicesIssuedEvent', () => {
    it('счёт общего набора: что напечатано в документе', () => {
        const event = buildInvoicesIssuedEvent(
            source(),
            [
                {
                    meta: {
                        number: '112-551',
                        setKind: 'general',
                        setIndex: 0,
                    },
                    fileUrl: 'https://gsr.bitrix24.ru/disk/1',
                },
            ],
            issuedAt,
        );

        expect(event).toMatchObject({
            domain: 'gsr.bitrix24.ru',
            dealId: 220625,
            userId: 7,
            providerId: 3,
            variantSmartId: 512,
            issuedAt,
        });
        expect(event?.invoices).toEqual([
            {
                number: '112-551',
                setKind: 'general',
                setIndex: 0,
                sum: 45000,
                rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
                complectCode: 'office',
                complectTitle: 'ГАРАНТ-Офис',
                contractType: 'internet',
                supplyTitle: 'Интернет 3 ОД',
                clientInn: '7707083893',
                clientName: 'ООО «Ромашка»',
                fileUrl: 'https://gsr.bitrix24.ru/disk/1',
            },
        ]);
    });

    it('счёт набора для сравнения берёт свой набор по индексу', () => {
        const event = buildInvoicesIssuedEvent(source(), [
            {
                meta: {
                    number: '112-550',
                    setKind: 'alternative',
                    setIndex: 1,
                },
                fileUrl: null,
            },
        ]);

        expect(event?.invoices[0]).toMatchObject({
            setKind: 'alternative',
            setIndex: 1,
            sum: 60000,
            complectTitle: 'ГАРАНТ-Эксперт',
        });
    });

    it('счёт без номера и счёт без своего набора пропускаются', () => {
        const event = buildInvoicesIssuedEvent(source(), [
            {
                meta: { number: '  ', setKind: 'general', setIndex: 0 },
                fileUrl: null,
            },
            {
                meta: {
                    number: '112-549',
                    setKind: 'alternative',
                    setIndex: 5,
                },
                fileUrl: null,
            },
            {
                meta: { number: '112-548', setKind: 'general', setIndex: 0 },
                fileUrl: null,
            },
        ]);

        expect(event?.invoices.map(invoice => invoice.number)).toEqual([
            '112-548',
        ]);
    });

    it('записать нечего или сделка не задана — события нет', () => {
        expect(buildInvoicesIssuedEvent(source(), [])).toBeNull();
        expect(
            buildInvoicesIssuedEvent(source({ dealId: '' }), [
                {
                    meta: { number: '1', setKind: 'general', setIndex: 0 },
                    fileUrl: null,
                },
            ]),
        ).toBeNull();
    });

    it('вариант известен, только когда участник КП один', () => {
        const file = {
            meta: { number: '1', setKind: 'general' as const, setIndex: 0 },
            fileUrl: null,
        };
        expect(
            buildInvoicesIssuedEvent(source({ variants: [] }), [file])
                ?.variantSmartId,
        ).toBeNull();
        expect(
            buildInvoicesIssuedEvent(
                source({
                    variants: [{ variantSmartId: 1 }, { variantSmartId: 2 }],
                }),
                [file],
            )?.variantSmartId,
        ).toBeNull();
    });

    it('без строки «итого» сумма счёта — сумма строк', () => {
        const noTotal = {
            ...set(
                [row('ГАРАНТ-Офис', 1, 40000, 'office'), row('LT', 1, 5000)],
                0,
            ),
            total: [],
        } as unknown as ProductRowSetDto;
        const event = buildInvoicesIssuedEvent(
            source({ sets: { general: [noTotal] } }),
            [
                {
                    meta: { number: '1', setKind: 'general', setIndex: 0 },
                    fileUrl: null,
                },
            ],
        );

        expect(event?.invoices[0]?.sum).toBe(45000);
    });
});
