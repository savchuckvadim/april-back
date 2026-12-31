import { BitrixService } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BxDocumentDeal } from 'generated/prisma';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import {
    ComplectComposition,
    ComplectModeEnum,
    ComplectOfferInfoblocksEnum,
} from '../../../modules/inner-deal/type/complect-composition.type';
import { CopyComplectVariantsService } from '../services/copy-complect-variants.service';

/** Настройки строк сделок со слепком: в тестах важна только колонка настроек. */
interface DealRows {
    /** Настройки строки исходной сделки (100); не заданы — настроек нет. */
    source?: ComplectComposition | null;
    /** Настройки строки целевой сделки (200), как их принёс слепок; по умолчанию те же, что у источника. */
    target?: ComplectComposition | null;
    /** Слепок сделки до цели не доехал: строки у цели нет. */
    targetMissing?: boolean;
}

/**
 * Вместе со сделкой в отдел сервиса переезжают ВСЕ наборы комплектов: у
 * каждого свой договор, в том числе другого типа. На каждый вариант заводится
 * свой элемент смарта на новой сделке.
 */
describe('CopyComplectVariantsService', () => {
    const ENTITY_TYPE_ID = 1046;

    const portalModelWith = (
        smart: { entityTypeId: number; crm: string } | undefined,
    ): PortalModel =>
        ({ getSmartByType: () => smart }) as unknown as PortalModel;

    const makeBitrix = (stageById: Record<number, string> = {}) => {
        let nextId = 9001;
        const itemGet = jest.fn().mockImplementation((id: string) =>
            Promise.resolve({
                result: {
                    item: {
                        id: Number(id),
                        title: `вариант ${id}`,
                        parentId2: 100,
                        stageId: stageById[Number(id)] ?? 'DT1046_1:DRAFT',
                        createdTime: '2026-01-01',
                        ufCrm15VariantName: `набор ${id}`,
                    },
                },
            }),
        );
        const itemAdd = jest
            .fn()
            .mockImplementation(() =>
                Promise.resolve({ result: { item: { id: nextId++ } } }),
            );
        const rowList = jest.fn().mockResolvedValue({
            result: { productRows: [{ id: 1, productName: 'Гарант' }] },
        });
        const rowSet = jest.fn().mockResolvedValue({ result: true });

        const bitrix = {
            item: { get: itemGet, add: itemAdd },
            productRow: { list: rowList, set: rowSet },
        } as unknown as BitrixService;

        return { bitrix, itemGet, itemAdd, rowList, rowSet };
    };

    const dealRow = (
        settings: ComplectComposition | null,
    ): Partial<BxDocumentDeal> => ({
        id: BigInt(1),
        settings: settings === null ? null : JSON.stringify(settings),
    });

    /** Настройки сборки комплекта, как их хранит слепок сделки. */
    const composition = (
        over: Partial<ComplectComposition> = {},
    ): ComplectComposition => ({
        mode: ComplectModeEnum.MULTI_CONTRACT,
        offer: {
            infoblocks: ComplectOfferInfoblocksEnum.MERGED,
            showAlternatives: true,
        },
        openVariantSmartId: null,
        ...over,
    });

    /**
     * `listVariants` спрашивают дважды: про исходную сделку и про целевую —
     * «не переносили ли уже». Целевая по умолчанию пуста. Строки сделок со
     * слепком (`findSnapshot`) по умолчанию без настроек.
     */
    const makeInnerDeal = (
        variants: Partial<BxDocumentDeal>[],
        targetVariants: Partial<BxDocumentDeal>[] = [],
        rows: DealRows = {},
    ) => {
        const listVariants = jest
            .fn()
            .mockImplementation((_domain: string, dealId: number) =>
                Promise.resolve(dealId === 200 ? targetVariants : variants),
            );
        const copySnapshot = jest
            .fn()
            .mockResolvedValue({ copied: true, reason: null, deal: null });

        const sourceSettings = rows.source ?? null;
        const targetSettings =
            rows.target === undefined ? sourceSettings : rows.target;
        const findSnapshot = jest
            .fn()
            .mockImplementation((_domain: string, dealId: number) => {
                if (dealId === 100) {
                    return Promise.resolve(dealRow(sourceSettings));
                }
                if (dealId === 200 && !rows.targetMissing) {
                    return Promise.resolve(dealRow(targetSettings));
                }
                return Promise.resolve(null);
            });
        const updateSettings = jest.fn().mockResolvedValue(dealRow(null));

        const innerDeal = {
            listVariants,
            copySnapshot,
            findSnapshot,
            updateSettings,
        } as unknown as InnerDealService;

        return {
            innerDeal,
            listVariants,
            copySnapshot,
            findSnapshot,
            updateSettings,
        };
    };

    it('смарт на портале не установлен — шаг проходит вхолостую', async () => {
        const { bitrix } = makeBitrix();
        const { innerDeal, listVariants } = makeInnerDeal([{ smartId: 5001 }]);
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith(undefined),
            innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 0,
            selected: 0,
            copied: 0,
            movedSourceIds: [],
            notMovedSourceIds: [],
        });
        expect(listVariants).not.toHaveBeenCalled();
    });

    it('вариантов нет — ничего не создаём', async () => {
        const { bitrix, itemAdd } = makeBitrix();
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([]).innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 0,
            selected: 0,
            copied: 0,
            movedSourceIds: [],
            notMovedSourceIds: [],
        });
        expect(itemAdd).not.toHaveBeenCalled();
    });

    it('на каждый вариант создаёт свой элемент на новой сделке', async () => {
        const { bitrix, itemAdd } = makeBitrix();
        const { innerDeal } = makeInnerDeal([
            { smartId: 5001 },
            { smartId: 5002 },
        ]);
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            innerDeal,
        );

        const result = await service.copy('d.ru', 100, 200, 7);

        expect(result).toEqual({
            found: 2,
            selected: 2,
            copied: 2,
            movedSourceIds: [5001, 5002],
            notMovedSourceIds: [],
        });
        expect(itemAdd).toHaveBeenCalledTimes(2);

        const [entityTypeId, fields] = itemAdd.mock.calls[0] as [
            string,
            Record<string, unknown>,
        ];
        expect(entityTypeId).toBe(String(ENTITY_TYPE_ID));
        // новая сделка, а не исходная
        expect(fields.parentId2).toBe(200);
        // значения варианта переносятся
        expect(fields.ufCrm15VariantName).toBe('набор 5001');
        // служебные поля старого элемента — нет
        expect(fields.id).toBeUndefined();
        expect(fields.createdTime).toBeUndefined();
        // а стадия переносится: это признак участия, выбор менеджера
        expect(fields.stageId).toBe('DT1046_1:DRAFT');
    });

    it('отклонённый вариант в новую сделку не едет', async () => {
        const { bitrix, itemAdd } = makeBitrix({
            5002: 'DT1046_1:REJECTED',
        });
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([{ smartId: 5001 }, { smartId: 5002 }]).innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 2,
            selected: 1,
            copied: 1,
            movedSourceIds: [5001],
            // отклонённый уже закрыт — робот не переписывает решение менеджера
            notMovedSourceIds: [],
        });
        expect(itemAdd).toHaveBeenCalledTimes(1);
    });

    it('открытый вариант («Текущий») не отменяет остальные — едут все незакрытые', async () => {
        // стадия «Текущий» ставится автоматически тому набору, который открыт
        // в конструкторе; отбор к переносу она менять не должна
        const { bitrix, itemAdd } = makeBitrix({
            5002: 'DT1046_1:CURRENT',
        });
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([{ smartId: 5001 }, { smartId: 5002 }]).innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 2,
            selected: 2,
            copied: 2,
            movedSourceIds: [5001, 5002],
            notMovedSourceIds: [],
        });
        expect(itemAdd).toHaveBeenCalledTimes(2);
    });

    describe('облегчённая передача (без заявки RPA)', () => {
        const smart = { entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' };

        it('едут участники, остальные незакрытые идут на закрытие', async () => {
            const { bitrix, itemAdd } = makeBitrix({
                5003: 'DT1046_1:REJECTED',
            });
            const service = new CopyComplectVariantsService(
                bitrix,
                portalModelWith(smart),
                makeInnerDeal([
                    { smartId: 5001 },
                    { smartId: 5002 },
                    { smartId: 5003 },
                ]).innerDeal,
            );

            expect(
                await service.copy('d.ru', 100, 200, 7, [5002]),
            ).toMatchObject({
                copied: 1,
                movedSourceIds: [5002],
                notMovedSourceIds: [5001],
            });
            expect(itemAdd).toHaveBeenCalledTimes(1);
        });

        describe('обновление сервисной сделки: наборы вместо прежних копий', () => {
            const TWO = [{ smartId: 5001 }, { smartId: 5002 }];
            const PREVIOUS = [{ smartId: 8001 }];

            const setup = (
                stageById: Record<number, string> = {},
                variants: Partial<BxDocumentDeal>[] = TWO,
            ) => {
                const mocks = makeBitrix(stageById);
                const inner = makeInnerDeal(variants, PREVIOUS, {
                    source: composition({ openVariantSmartId: 5001 }),
                });
                const service = new CopyComplectVariantsService(
                    mocks.bitrix,
                    portalModelWith(smart),
                    inner.innerDeal,
                );
                const replace = (participantIds: number[]) =>
                    service.replace('d.ru', 100, 200, 7, participantIds);
                return { ...mocks, ...inner, replace };
            };

            /** Стадии созданных копий, по порядку. */
            const copyStages = (itemAdd: jest.Mock) =>
                itemAdd.mock.calls.map(
                    call => (call as [string, { stageId?: string }])[1].stageId,
                );

            it('участник едет, прежние копии и неучастники идут на закрытие', async () => {
                const { itemAdd, replace, updateSettings } = setup();

                expect(await replace([5001])).toEqual({
                    found: 2,
                    selected: 1,
                    copied: 1,
                    movedSourceIds: [5001],
                    notMovedSourceIds: [5002, 8001],
                    failure: null,
                });
                expect(itemAdd).toHaveBeenCalledTimes(1);
                expect(updateSettings).toHaveBeenCalledWith(
                    'd.ru',
                    200,
                    expect.objectContaining({ openVariantSmartId: 9001 }),
                );
            });

            it.each([
                ['«Успехом» после первой передачи', 'SUCCESS'],
                ['как «Не состоялся»: его не выбрали в прошлый раз', 'FAILED'],
            ])(
                'участник закрыт %s: едет, у копии стадия «Поставка»',
                async (_label, stage) => {
                    const { itemAdd, replace } = setup({
                        5001: `DT1046_1:${stage}`,
                    });

                    expect(await replace([5001])).toMatchObject({
                        movedSourceIds: [5001],
                        failure: null,
                    });
                    expect(copyStages(itemAdd)).toEqual(['DT1046_1:SUPPLY']);
                },
            );

            it('участников нет, всё закрыто: состав несёт слепок, прежние копии закрываются', async () => {
                const { itemAdd, replace, updateSettings } = setup({
                    5001: 'DT1046_1:SUCCESS',
                    5002: 'DT1046_1:FAILED',
                });

                expect(await replace([])).toMatchObject({
                    movedSourceIds: [],
                    notMovedSourceIds: [8001],
                    failure: null,
                });
                expect(itemAdd).not.toHaveBeenCalled();
                expect(updateSettings).toHaveBeenCalledWith(
                    'd.ru',
                    200,
                    expect.objectContaining({ openVariantSmartId: null }),
                );
            });

            it('второй набор не скопировался: закрывается новая копия, прежние остаются', async () => {
                const { itemAdd, replace, updateSettings } = setup();
                itemAdd
                    .mockResolvedValueOnce({ result: { item: { id: 9001 } } })
                    .mockRejectedValueOnce(new Error('timeout'));

                expect(await replace([5001, 5002])).toEqual({
                    found: 2,
                    selected: 0,
                    copied: 0,
                    movedSourceIds: [],
                    notMovedSourceIds: [9001],
                    failure: 'timeout',
                });
                expect(updateSettings).toHaveBeenCalledWith(
                    'd.ru',
                    200,
                    expect.objectContaining({ openVariantSmartId: null }),
                );
            });

            it('Битрикс не вернул id копии: это тоже сбой', async () => {
                const { itemAdd, replace } = setup();
                itemAdd.mockResolvedValueOnce({ result: { item: {} } });

                expect(await replace([5001])).toMatchObject({
                    movedSourceIds: [],
                    notMovedSourceIds: [],
                    failure: 'вариант 5001 не скопирован',
                });
            });

            it('участник не прочитан: ничего не создаётся, прежние остаются', async () => {
                const { itemAdd, itemGet, replace } = setup();
                itemGet.mockResolvedValueOnce({ result: { item: null } });

                expect(await replace([5001, 5002])).toMatchObject({
                    notMovedSourceIds: [],
                    failure: 'прочитаны не все варианты исходной сделки',
                });
                expect(itemAdd).not.toHaveBeenCalled();
            });
        });
    });

    it('сбой посреди переноса роняет шаг робота: заявка повторит его', async () => {
        const { bitrix, itemAdd } = makeBitrix();
        itemAdd.mockRejectedValue(new Error('timeout'));
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([{ smartId: 5001 }]).innerDeal,
        );

        await expect(service.copy('d.ru', 100, 200, 7)).rejects.toThrow(
            'timeout',
        );
    });

    it('слепок каждого варианта привязывается к НОВОМУ элементу смарта', async () => {
        const { bitrix } = makeBitrix();
        const { innerDeal, copySnapshot } = makeInnerDeal([{ smartId: 5001 }]);
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            innerDeal,
        );

        await service.copy('d.ru', 100, 200, 7);

        expect(copySnapshot).toHaveBeenCalledWith({
            domain: 'd.ru',
            source: { kind: 'variant', dealId: 100, variantSmartId: 5001 },
            targetDealId: 200,
            variantSmartId: 9001,
            userId: 7,
            department: 'service',
            force: true,
        });
    });

    it('товарные строки переносятся из элемента в элемент без старых id', async () => {
        const { bitrix, rowList, rowSet } = makeBitrix();
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([{ smartId: 5001 }]).innerDeal,
        );

        await service.copy('d.ru', 100, 200, 7);

        // ownerType берётся из smarts.crm без хвостового подчёркивания
        expect(rowList).toHaveBeenCalledWith({
            '=ownerType': 'T416',
            '=ownerId': 5001,
        });
        const [payload] = rowSet.mock.calls[0] as [
            { ownerId: number; productRows: { id?: number }[] },
        ];
        expect(payload.ownerId).toBe(9001);
        expect(payload.productRows[0].id).toBeUndefined();
    });

    describe('перезаключение: наборы следующего периода', () => {
        const SERVICE_SMART_ID = 901;
        const snapshot = { schemaVersion: 2, sets: {} };
        const productRows = [{ productName: 'Гарант-Аналитик', price: 100 }];

        const opened = composition({ openVariantSmartId: 5001 });

        const prepare = (
            targetVariants: Partial<BxDocumentDeal>[] = [],
            source: ComplectComposition | null = opened,
        ) => {
            const bx = makeBitrix();
            const inner = makeInnerDeal(
                [{ smartId: 5001 }, { smartId: 5002 }],
                targetVariants,
                { source },
            );
            const findByServiceSmartId = jest.fn();
            const service = new CopyComplectVariantsService(
                bx.bitrix,
                portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
                {
                    ...inner.innerDeal,
                    findByServiceSmartId,
                } as unknown as InnerDealService,
            );
            const copy = () =>
                service.copy('d.ru', 100, 200, 7, [], SERVICE_SMART_ID);
            return { ...bx, ...inner, findByServiceSmartId, copy };
        };

        const copyWith = async (
            periodVariants: unknown,
            source: ComplectComposition | null = opened,
        ) => {
            const prepared = prepare([], source);
            prepared.findByServiceSmartId.mockResolvedValue({
                rows: JSON.stringify({
                    schemaVersion: 2,
                    documents: { periodVariants },
                }),
            });
            const result = await prepared.copy();
            expect(prepared.findByServiceSmartId).toHaveBeenCalledWith(
                'd.ru',
                SERVICE_SMART_ID,
            );
            return { ...prepared, result };
        };

        it('у копии набор периода; вариант, который в нём не открывали, едет со своим', async () => {
            const { rowList, rowSet, copySnapshot } = await copyWith({
                composition: opened,
                builds: [{ variantSmartId: 5001, snapshot, productRows }],
            });

            expect(rowSet.mock.calls).toEqual([
                [{ ownerType: 'T416', ownerId: 9001, productRows }],
                [
                    {
                        ownerType: 'T416',
                        ownerId: 9002,
                        productRows: [{ productName: 'Гарант' }],
                    },
                ],
            ]);
            // строки действующего комплекта нужны только второму
            expect(rowList).toHaveBeenCalledTimes(1);
            expect(
                copySnapshot.mock.calls.map(([params]) => params as unknown),
            ).toEqual([
                expect.objectContaining({
                    variantSmartId: 9001,
                    rows: JSON.stringify(snapshot),
                }),
                expect.objectContaining({
                    variantSmartId: 9002,
                    rows: undefined,
                }),
            ]);
        });

        it('строк у набора периода нет: едут строки варианта', async () => {
            const { rowList, rowSet } = await copyWith({
                composition: opened,
                builds: [{ variantSmartId: 5001, snapshot, productRows: [] }],
            });

            expect(rowList).toHaveBeenCalledTimes(2);
            expect(rowSet).toHaveBeenCalledTimes(2);
        });

        it('режим и открытый вариант следующего периода, у действующего комплекта были другие', async () => {
            const { updateSettings } = await copyWith({
                composition: composition({
                    mode: ComplectModeEnum.SINGLE_CONTRACT,
                    openVariantSmartId: 5002,
                }),
                builds: [],
            });

            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                composition({
                    mode: ComplectModeEnum.SINGLE_CONTRACT,
                    openVariantSmartId: 9002,
                }),
            );
        });

        it('в следующем периоде вариант не открыт: указатель действующего не переносится', async () => {
            const { updateSettings } = await copyWith({
                composition: composition(),
                builds: [],
            });

            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                expect.objectContaining({ openVariantSmartId: null }),
            );
        });

        it('у сделки настроек сборки нет: вариант периода всё равно открыт', async () => {
            const { updateSettings } = await copyWith(
                { composition: opened, builds: [] },
                null,
            );

            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                composition({ openVariantSmartId: 9001 }),
            );
        });

        it('вариант отклонён на следующий период, участников в заявке нет: он не едет и закрывается', async () => {
            const { itemAdd, result } = await copyWith({
                composition: composition(),
                builds: [
                    { variantSmartId: 5001, snapshot, productRows },
                    { variantSmartId: 5002, snapshot, productRows },
                ],
                stages: [
                    { variantSmartId: 5001, stage: 'cvar_rejected' },
                    { variantSmartId: 5002, stage: 'cvar_supply' },
                ],
                isComplete: true,
            });

            expect(itemAdd).toHaveBeenCalledTimes(1);
            expect(result).toMatchObject({
                movedSourceIds: [5002],
                notMovedSourceIds: [5001],
            });
        });

        it('вариант завели в текущем периоде после сохранения следующего: он не едет', async () => {
            const { itemAdd, result } = await copyWith({
                composition: opened,
                builds: [{ variantSmartId: 5001, snapshot, productRows }],
                isComplete: true,
            });

            expect(itemAdd).toHaveBeenCalledTimes(1);
            expect(result).toMatchObject({
                movedSourceIds: [5001],
                notMovedSourceIds: [5002],
            });
        });

        it('слепок периода собирал прежний конструктор: едет то, что лежит в вариантах', async () => {
            const { rowList, updateSettings } = await copyWith(undefined);

            expect(rowList).toHaveBeenCalledTimes(2);
            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                expect.objectContaining({ openVariantSmartId: 9001 }),
            );
        });

        it('слепок не прочитался: копий нет, шаг робота повторится', async () => {
            const { copy, findByServiceSmartId, itemAdd } = prepare();
            findByServiceSmartId.mockRejectedValue(
                new Error('база недоступна'),
            );

            await expect(copy()).rejects.toThrow('база недоступна');
            expect(itemAdd).not.toHaveBeenCalled();
        });

        it('варианты уже в новой сделке: слепок не читается', async () => {
            const { copy, findByServiceSmartId } = prepare([{ smartId: 9001 }]);

            await copy();

            expect(findByServiceSmartId).not.toHaveBeenCalled();
        });
    });

    it('повторный прогон робота не плодит копии вариантов', async () => {
        const { bitrix, itemAdd } = makeBitrix();
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            // в целевой сделке варианты уже есть — значит перенос был
            makeInnerDeal([{ smartId: 5001 }], [{ smartId: 9001 }]).innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 1,
            selected: 0,
            copied: 0,
            movedSourceIds: [],
            notMovedSourceIds: [],
        });
        expect(itemAdd).not.toHaveBeenCalled();
    });

    it('элемент не прочитался — остальные варианты всё равно переезжают', async () => {
        const { bitrix, itemGet } = makeBitrix();
        itemGet.mockResolvedValueOnce({ result: { item: null } });
        const service = new CopyComplectVariantsService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
            makeInnerDeal([{ smartId: 5001 }, { smartId: 5002 }]).innerDeal,
        );

        expect(await service.copy('d.ru', 100, 200, 7)).toEqual({
            found: 2,
            selected: 1,
            copied: 1,
            movedSourceIds: [5002],
            notMovedSourceIds: [],
        });
    });

    describe('открытый вариант в настройках целевой сделки', () => {
        const TWO = [{ smartId: 5001 }, { smartId: 5002 }];

        const setup = (
            rows: DealRows,
            over: {
                variants?: Partial<BxDocumentDeal>[];
                targetVariants?: Partial<BxDocumentDeal>[];
                stageById?: Record<number, string>;
            } = {},
        ) => {
            const mocks = makeBitrix(over.stageById);
            const inner = makeInnerDeal(
                over.variants ?? TWO,
                over.targetVariants ?? [],
                rows,
            );
            const service = new CopyComplectVariantsService(
                mocks.bitrix,
                portalModelWith({ entityTypeId: ENTITY_TYPE_ID, crm: 'T416_' }),
                inner.innerDeal,
            );
            return { service, ...mocks, ...inner };
        };

        it('указатель получает id копии открытого варианта, остальные настройки остаются', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5002 }),
            });

            await service.copy('d.ru', 100, 200, 7);

            // копии создаются в порядке вариантов: 5001 → 9001, 5002 → 9002
            expect(updateSettings).toHaveBeenCalledTimes(1);
            expect(updateSettings).toHaveBeenCalledWith('d.ru', 200, {
                mode: ComplectModeEnum.MULTI_CONTRACT,
                offer: {
                    infoblocks: ComplectOfferInfoblocksEnum.MERGED,
                    showAlternatives: true,
                },
                openVariantSmartId: 9002,
            });
        });

        it('открытый вариант не переехал — указатель обнуляется', async () => {
            // отклонённый вариант остаётся на исходной сделке
            const { service, updateSettings } = setup(
                { source: composition({ openVariantSmartId: 5002 }) },
                { stageById: { 5002: 'DT1046_1:REJECTED' } },
            );

            const result = await service.copy('d.ru', 100, 200, 7);

            expect(result.movedSourceIds).toEqual([5001]);
            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                expect.objectContaining({ openVariantSmartId: null }),
            );
        });

        it('копия открытого варианта не создалась — указатель обнуляется', async () => {
            const { service, updateSettings, itemAdd } = setup({
                source: composition({ openVariantSmartId: 5001 }),
            });
            itemAdd.mockResolvedValueOnce({ result: { item: {} } });

            const result = await service.copy('d.ru', 100, 200, 7);

            expect(result.movedSourceIds).toEqual([5002]);
            expect(updateSettings).toHaveBeenCalledWith(
                'd.ru',
                200,
                expect.objectContaining({ openVariantSmartId: null }),
            );
        });

        it('остальное в настройках цели остаётся таким, каким его принёс слепок', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5001 }),
                target: composition({
                    mode: ComplectModeEnum.SINGLE_CONTRACT,
                    openVariantSmartId: 5001,
                }),
            });

            await service.copy('d.ru', 100, 200, 7);

            expect(updateSettings).toHaveBeenCalledWith('d.ru', 200, {
                mode: ComplectModeEnum.SINGLE_CONTRACT,
                offer: {
                    infoblocks: ComplectOfferInfoblocksEnum.MERGED,
                    showAlternatives: true,
                },
                openVariantSmartId: 9001,
            });
        });

        it('у цели настроек нет — берутся настройки источника с новым id', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5001 }),
                target: null,
            });

            await service.copy('d.ru', 100, 200, 7);

            expect(updateSettings).toHaveBeenCalledWith('d.ru', 200, {
                mode: ComplectModeEnum.MULTI_CONTRACT,
                offer: {
                    infoblocks: ComplectOfferInfoblocksEnum.MERGED,
                    showAlternatives: true,
                },
                openVariantSmartId: 9001,
            });
        });

        it('повторный прогон настройки целевой сделки не трогает', async () => {
            const { service, itemAdd, updateSettings } = setup(
                {
                    source: composition({ openVariantSmartId: 5001 }),
                    // в цели id давно новые
                    target: composition({ openVariantSmartId: 9001 }),
                },
                // варианты в цели уже есть — значит перенос был
                { targetVariants: [{ smartId: 9001 }] },
            );

            await service.copy('d.ru', 100, 200, 7);

            expect(itemAdd).not.toHaveBeenCalled();
            expect(updateSettings).not.toHaveBeenCalled();
        });

        it('у источника нет открытого варианта — настройки не пишем', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: null }),
            });

            await service.copy('d.ru', 100, 200, 7);

            expect(updateSettings).not.toHaveBeenCalled();
        });

        it('у источника нет настроек вовсе — настройки не пишем', async () => {
            const { service, updateSettings } = setup({ source: null });

            const result = await service.copy('d.ru', 100, 200, 7);

            expect(result.movedSourceIds).toEqual([5001, 5002]);
            expect(updateSettings).not.toHaveBeenCalled();
        });

        it('слепок сделки до цели не доехал — строку с одними настройками не заводим', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5001 }),
                targetMissing: true,
            });

            const result = await service.copy('d.ru', 100, 200, 7);

            expect(result.movedSourceIds).toEqual([5001, 5002]);
            expect(updateSettings).not.toHaveBeenCalled();
        });

        it('настройки пишутся после копирования слепков вариантов', async () => {
            const { service, updateSettings, copySnapshot } = setup({
                source: composition({ openVariantSmartId: 5001 }),
            });

            await service.copy('d.ru', 100, 200, 7);

            const lastSnapshot = Math.max(
                ...copySnapshot.mock.invocationCallOrder,
            );
            expect(updateSettings.mock.invocationCallOrder[0]).toBeGreaterThan(
                lastSnapshot,
            );
        });

        it('сбой записи настроек не роняет перенос: исходники всё равно закрываются', async () => {
            const { service, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5001 }),
            });
            updateSettings.mockRejectedValueOnce(new Error('БД недоступна'));

            await expect(
                service.copy('d.ru', 100, 200, 7),
            ).resolves.toMatchObject({
                copied: 2,
                movedSourceIds: [5001, 5002],
            });
        });

        it('сбой чтения настроек не роняет перенос', async () => {
            const { service, findSnapshot, updateSettings } = setup({
                source: composition({ openVariantSmartId: 5001 }),
            });
            findSnapshot.mockRejectedValue(new Error('БД недоступна'));

            await expect(
                service.copy('d.ru', 100, 200, 7),
            ).resolves.toMatchObject({
                copied: 2,
                movedSourceIds: [5001, 5002],
            });
            expect(updateSettings).not.toHaveBeenCalled();
        });
    });
});
