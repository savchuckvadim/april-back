import 'reflect-metadata';
import type { PreparedInvoiceMeta } from '@app/konstructor/offer-word/interface/document.interface';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';
import { buildInvoiceMeta, InvoiceMetaSource } from '../lib/build-invoice-meta';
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

/** Запрос, из которого собран счёт (у счетов по вариантам он свой). */
const request = (
    patch: Partial<InvoiceMetaSource> = {},
): InvoiceMetaSource => ({
    recipient: { inn: ' 7707083893 ', companyName: 'ООО «Ромашка»' },
    contractType: 'internet',
    clientType: 'org',
    supply: { name: 'Интернет 3 ОД' },
    sets: {
        general: [set([row('ГАРАНТ-Офис', 1, 45000, 'office')], 45000)],
        alternative: [
            set([row('ГАРАНТ-Юрист', 1, 30000, 'lawyer')], 30000),
            set([row('ГАРАНТ-Эксперт', 1, 60000, 'expert')], 60000),
        ],
    },
    ...patch,
});

describe('buildInvoiceMeta', () => {
    it('счёт общего набора: что напечатано в документе', () => {
        expect(buildInvoiceMeta(request(), '112-551', 'general', 0)).toEqual({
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
            clientType: 'org',
            snapshot: expect.objectContaining({
                v: 1,
                clientType: 'org',
                contractType: 'internet',
            }) as unknown,
        });
    });

    it('снимок — копия набора этого счёта, без ссылок на запрос', () => {
        const source = request();
        const meta = buildInvoiceMeta(source, '112-550', 'alternative', 1);
        const snapshotSet = meta?.snapshot?.set as { total: unknown[] };

        expect(snapshotSet).toEqual(
            JSON.parse(JSON.stringify(source.sets.alternative?.[1])),
        );
        expect(snapshotSet).not.toBe(source.sets.alternative?.[1]);
    });

    it('счёт набора для сравнения берёт свой набор по индексу', () => {
        expect(
            buildInvoiceMeta(request(), '112-550', 'alternative', 1),
        ).toMatchObject({
            sum: 60000,
            complectTitle: 'ГАРАНТ-Эксперт',
        });
    });

    it('запрос варианта: набор берётся из него, а не из верхнего уровня', () => {
        // у счёта по варианту в запросе свои наборы: общий набор один, сравнения нет
        const variantRequest = request({
            sets: {
                general: [
                    set(
                        [row('ГАРАНТ-Предприятие', 2, 90000, 'company')],
                        90000,
                    ),
                ],
                alternative: [],
            },
        });

        expect(
            buildInvoiceMeta(variantRequest, '112-552', 'general', 0),
        ).toMatchObject({ sum: 90000, complectTitle: 'ГАРАНТ-Предприятие' });
    });

    it('вариант запроса попадает в метку, сколько бы участников ни было у КП', () => {
        expect(
            buildInvoiceMeta(
                request({ variantSmartId: 5231 }),
                '112-553',
                'general',
                0,
            )?.variantSmartId,
        ).toBe(5231);
    });

    it('варианта у запроса нет или он не число — ключа в метке нет', () => {
        expect(
            buildInvoiceMeta(request(), '1', 'general', 0),
        ).not.toHaveProperty('variantSmartId');
        expect(
            buildInvoiceMeta(
                request({ variantSmartId: null }),
                '1',
                'general',
                0,
            ),
        ).not.toHaveProperty('variantSmartId');
    });

    it('набора нет в запросе — метки нет', () => {
        expect(buildInvoiceMeta(request(), '1', 'alternative', 5)).toBeNull();
    });

    it('без строки «итого» сумма счёта — сумма строк', () => {
        const noTotal = {
            ...set(
                [row('ГАРАНТ-Офис', 1, 40000, 'office'), row('LT', 1, 5000)],
                0,
            ),
            total: [],
        } as unknown as ProductRowSetDto;

        expect(
            buildInvoiceMeta(
                request({ sets: { general: [noTotal] } }),
                '1',
                'general',
                0,
            )?.sum,
        ).toBe(45000);
    });

    it('суммы в журнал — до копеек: хвост сложения строк не записывается', () => {
        // три строки по 21604.8 в сумме дают 64814.399999999994
        const noTotal = {
            ...set(
                [
                    row('ГАРАНТ-Офис', 1, 21604.8, 'office'),
                    row('LT', 1, 21604.8),
                    row('Консалтинг', 1, 21604.8),
                ],
                0,
            ),
            total: [],
        } as unknown as ProductRowSetDto;

        const meta = buildInvoiceMeta(
            request({ sets: { general: [noTotal] } }),
            '1',
            'general',
            0,
        );

        expect(meta?.sum).toBe(64814.4);
    });

    it('строка «итого» и строки с хвостом округляются, половина копейки — вверх', () => {
        const meta = buildInvoiceMeta(
            request({
                sets: {
                    general: [
                        set(
                            [
                                row(
                                    'ГАРАНТ-Офис',
                                    1,
                                    64814.399999999994,
                                    'office',
                                ),
                            ],
                            1.005,
                        ),
                    ],
                },
            }),
            '1',
            'general',
            0,
        );

        expect(meta?.sum).toBe(1.01);
        expect(meta?.rows).toEqual([
            { name: 'ГАРАНТ-Офис', quantity: 1, sum: 64814.4 },
        ]);
    });
});

const source = (
    patch: Partial<InvoicesIssuedSource> = {},
): InvoicesIssuedSource => ({
    domain: 'gsr.bitrix24.ru',
    dealId: '220625',
    userId: 7,
    providerId: 3,
    variants: [{ variantSmartId: '512' }],
    ...patch,
});

const file = (
    number: string,
    fileUrl: string | null = null,
): { meta: PreparedInvoiceMeta; fileUrl: string | null } => ({
    meta: buildInvoiceMeta(
        request(),
        number,
        'general',
        0,
    ) as PreparedInvoiceMeta,
    fileUrl,
});

const issuedAt = new Date('2026-12-05T09:00:00Z');

describe('buildInvoicesIssuedEvent', () => {
    it('сделка, поставщик, вариант и счета с файлами', () => {
        const event = buildInvoicesIssuedEvent(
            source(),
            [file('112-551', 'https://gsr.bitrix24.ru/disk/1')],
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
        expect(event?.invoices[0]).toMatchObject({
            number: '112-551',
            sum: 45000,
            complectTitle: 'ГАРАНТ-Офис',
            fileUrl: 'https://gsr.bitrix24.ru/disk/1',
        });
    });

    it('счёт без номера пропускается', () => {
        const event = buildInvoicesIssuedEvent(source(), [
            file('  '),
            file('112-548'),
        ]);

        expect(event?.invoices.map(invoice => invoice.number)).toEqual([
            '112-548',
        ]);
    });

    it('записать нечего или сделка не задана — события нет', () => {
        expect(buildInvoicesIssuedEvent(source(), [])).toBeNull();
        expect(
            buildInvoicesIssuedEvent(source({ dealId: '' }), [file('1')]),
        ).toBeNull();
    });

    it('вариант счёта из метки доходит до черновика при нескольких участниках', () => {
        const event = buildInvoicesIssuedEvent(
            source({
                variants: [{ variantSmartId: 1 }, { variantSmartId: 2 }],
            }),
            [
                {
                    meta: buildInvoiceMeta(
                        request({ variantSmartId: 2 }),
                        '112-560',
                        'general',
                        0,
                    ) as PreparedInvoiceMeta,
                    fileUrl: null,
                },
            ],
        );

        // у события вариант неизвестен, у самого счёта известен
        expect(event?.variantSmartId).toBeNull();
        expect(event?.invoices[0].variantSmartId).toBe(2);
    });

    it('id файла на Диске идёт в черновик, нет id — null', () => {
        const event = buildInvoicesIssuedEvent(source(), [
            {
                ...file('112-561', 'https://gsr.bitrix24.ru/disk/2'),
                diskFileId: 9001,
            },
            file('112-562'),
        ]);

        expect(event?.invoices.map(invoice => invoice.diskFileId)).toEqual([
            9001,
            null,
        ]);
    });

    it('менеджер из подписи счёта идёт в событие отдельно от того, кто выставил', () => {
        expect(
            buildInvoicesIssuedEvent(source({ managerUserId: 501 }), [
                file('1'),
            ]),
        ).toMatchObject({ userId: 7, managerUserId: 501 });
        expect(
            buildInvoicesIssuedEvent(source({ managerUserId: '501' }), [
                file('1'),
            ])?.managerUserId,
        ).toBe(501);
    });

    it('менеджера нет или он не id — null: менеджером останется выставивший', () => {
        for (const managerUserId of [undefined, null, 0, 'abc', '']) {
            expect(
                buildInvoicesIssuedEvent(source({ managerUserId }), [file('1')])
                    ?.managerUserId,
            ).toBeNull();
        }
    });

    it('вариант известен, только когда участник КП один', () => {
        expect(
            buildInvoicesIssuedEvent(source({ variants: [] }), [file('1')])
                ?.variantSmartId,
        ).toBeNull();
        expect(
            buildInvoicesIssuedEvent(
                source({
                    variants: [{ variantSmartId: 1 }, { variantSmartId: 2 }],
                }),
                [file('1')],
            )?.variantSmartId,
        ).toBeNull();
    });
});
