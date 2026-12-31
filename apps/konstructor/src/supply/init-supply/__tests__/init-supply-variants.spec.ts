import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ContractSpecificationCodeEnum } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { InitSupplyDto } from '../dto/init-supply.dto';
import {
    buildVariantLinksField,
    initSupplyForVariant,
    participantVariantIds,
    regionForVariant,
    selectLeftoutVariantIds,
    specificationFromComplect,
} from '../lib/init-supply-variants';

/**
 * Заявка с несколькими наборами: на каждого участника своя страница в
 * таймлайне и ссылки на элементы вариантов в поле заявки.
 */
describe('init-supply: варианты', () => {
    const variant = (over: Partial<DocumentVariantDto>): DocumentVariantDto =>
        ({
            variantSmartId: 9001,
            title: 'Юрист',
            contractType: CONTRACT_LTYPE.ABON,
            complect: [],
            rows: [],
            sets: { general: [], alternative: [] },
            total: { name: 'Итого' },
            ...over,
        }) as unknown as DocumentVariantDto;

    const dto = (over: Partial<InitSupplyDto> = {}): InitSupplyDto =>
        ({
            domain: 'gsr.bitrix24.ru',
            companyName: 'ООО Ромашка',
            contractType: CONTRACT_LTYPE.LIC,
            complect: [{ groupsName: 'сделка' }],
            total: [{ name: 'Итого сделки' }],
            contractSpecificationState: {
                items: [{ code: 'complect_name', value: 'X' }],
            },
            ...over,
        }) as unknown as InitSupplyDto;

    it('страница участника берёт комплект из варианта, сделку — из заявки', () => {
        const view = initSupplyForVariant(
            dto(),
            variant({ contractType: CONTRACT_LTYPE.ABON }),
        );

        expect(view.companyName).toBe('ООО Ромашка');
        expect(view.contractType).toBe(CONTRACT_LTYPE.ABON);
        expect(view.total).toEqual([{ name: 'Итого' }]);
        // спецификации у варианта нет — остаётся спецификация заявки
        expect(view.contractSpecificationState.items[0].code).toBe(
            'complect_name',
        );
    });

    describe('регион страницы участника', () => {
        const region = {
            number: 0,
            abs: 1,
            name: 'stavropol',
            title: 'Ставропольский край',
            infoblock: 'Законодательство Ставропольского края',
        };
        const withBlock = (block: Record<string, unknown>) =>
            variant({
                complect: [
                    { type: 'npa', value: [{ checked: true, ...block }] },
                ] as unknown as DocumentVariantDto['complect'],
            });
        const titleFor = (block: Record<string, unknown>) =>
            regionForVariant(region, withBlock(block)).title;

        it('законодательство региона в наполнении есть — название остаётся', () => {
            expect(titleFor({ code: 'reg', title: region.infoblock })).toBe(
                region.title,
            );
            expect(titleFor({ code: 'stavropol' })).toBe(region.title);
        });

        it('вариант собран для другого региона — названия нет', () => {
            expect(
                titleFor({ code: 'reg', title: 'Законодательство Москвы' }),
            ).toBe('');
            expect(titleFor({ code: 'stavropol', checked: false })).toBe('');
            expect(regionForVariant(region, variant({})).title).toBe('');
        });
    });

    describe('спецификация из наполнения', () => {
        const complect = (type: string, names: string[]) =>
            ({
                groupsName: type,
                type,
                value: names.map(name => ({ name, checked: true })),
            }) as unknown as DocumentVariantDto['complect'][number];

        it('инфоблоки и имя комплекта — из варианта, остальное — из заявки', () => {
            const spec = specificationFromComplect(
                variant({
                    title: 'Юрист',
                    complect: [
                        complect('npa', ['НПА']),
                        complect('la', ['Практика']),
                        complect('er', ['Энциклопедия']),
                    ],
                }),
                {
                    items: [
                        { code: 'complect_name', value: 'X' },
                        { code: 'specification_iblocks', value: 'старое' },
                        { code: 'specification_supply', value: 'ОД сделки' },
                    ],
                } as unknown as InitSupplyDto['contractSpecificationState'],
            );
            const byCode = Object.fromEntries(
                spec.items.map(item => [item.code, item.value]),
            );

            expect(byCode.complect_name).toBe('Юрист');
            expect(byCode.specification_iblocks).toBe('НПА\nПрактика');
            expect(byCode.specification_ers).toBe('Энциклопедия');
            // поле про ОД не относится к наполнению — остаётся от заявки
            expect(byCode.specification_supply).toBe('ОД сделки');
        });

        it('пакеты ЭР заявки участнику не достаются: есть только свои', () => {
            const base = {
                items: [
                    {
                        code: 'specification_ers_packets',
                        value: 'Пакет заявки',
                    },
                    {
                        code: 'specification_ers_in_packets',
                        value: 'ЭР заявки',
                    },
                ],
            } as unknown as InitSupplyDto['contractSpecificationState'];
            const valueOf = (
                groups: DocumentVariantDto['complect'],
                code: string,
            ) =>
                specificationFromComplect(
                    variant({ complect: groups }),
                    base,
                ).items.find(item => item.code === code)?.value;
            const without = [complect('npa', ['НПА'])];
            const own = [...without, complect('per', ['Пакет юристу'])];

            expect(valueOf(own, 'specification_ers_packets')).toBe(
                'Пакет юристу',
            );
            expect(valueOf(own, 'specification_ers_in_packets')).toBe(
                undefined,
            );
            expect(valueOf(without, 'specification_ers_packets')).toBe(
                undefined,
            );
        });

        it('невыбранные инфоблоки не попадают', () => {
            const spec = specificationFromComplect(
                variant({
                    complect: [
                        {
                            groupsName: 'npa',
                            type: 'npa',
                            value: [
                                { name: 'Да', checked: true },
                                { name: 'Нет', checked: false },
                            ],
                        } as unknown as DocumentVariantDto['complect'][number],
                    ],
                }),
                {
                    items: [],
                } as unknown as InitSupplyDto['contractSpecificationState'],
            );

            expect(
                spec.items.find(
                    item => item.code === ContractSpecificationCodeEnum.IBLOCKS,
                )?.value,
            ).toBe('Да');
        });
    });

    describe('поле со ссылками на варианты', () => {
        const portalModel = (
            fieldId: string | undefined,
            crm: string | undefined,
        ) =>
            ({
                getRpaFieldBitrixIdByCode: () => fieldId,
                getSmartByType: () => (crm ? { crm } : undefined),
            }) as unknown as PortalModel;

        it('ссылки в формате динамического типа: префикс из smarts.crm + id', () => {
            const fields = buildVariantLinksField(
                dto({
                    variants: [
                        variant({ variantSmartId: 9001 }),
                        variant({ variantSmartId: 9002 }),
                    ],
                }),
                portalModel('UF_RPA_9_VARIANTS', 'T416_'),
            );

            expect(fields).toEqual({
                UF_RPA_9_VARIANTS: ['T416_9001', 'T416_9002'],
            });
        });

        it('поля на портале нет — заявка создаётся без ссылок, а не с undefined-ключом', () => {
            expect(
                buildVariantLinksField(
                    dto({ variants: [variant({})] }),
                    portalModel(undefined, 'T416_'),
                ),
            ).toEqual({});
        });

        it('вариантов нет — поле не трогаем', () => {
            expect(
                buildVariantLinksField(dto(), portalModel('UF', 'T416_')),
            ).toEqual({});
        });
    });

    describe('участники заявки и варианты вне поставки', () => {
        it('участники — положительные целые id без повторов, в порядке запроса', () => {
            const ids = participantVariantIds(
                dto({
                    variants: [
                        variant({ variantSmartId: 9002 }),
                        variant({ variantSmartId: 9001 }),
                        variant({ variantSmartId: 9002 }),
                        variant({ variantSmartId: null }),
                        variant({ variantSmartId: 0 }),
                    ],
                }),
            );

            expect(ids).toEqual([9002, 9001]);
        });

        it('запрос без вариантов даёт пустой список участников', () => {
            expect(participantVariantIds(dto())).toEqual([]);
            expect(participantVariantIds(dto({ variants: [] }))).toEqual([]);
        });

        it('вне поставки остаются строки сделки, чьих id нет среди участников', () => {
            expect(
                selectLeftoutVariantIds(
                    [
                        { smartId: 5001 },
                        { smartId: 5002 },
                        { smartId: 5002 },
                        { smartId: null },
                    ],
                    [5001],
                ),
            ).toEqual([5002]);
        });

        it('без участников закрывать нечего', () => {
            expect(selectLeftoutVariantIds([{ smartId: 5001 }], [])).toEqual(
                [],
            );
        });
    });
});
