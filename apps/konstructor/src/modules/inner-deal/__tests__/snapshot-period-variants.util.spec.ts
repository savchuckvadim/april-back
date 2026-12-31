import { readSnapshotPeriodVariants } from '../lib/snapshot-period-variants.util';
import {
    ComplectModeEnum,
    DEFAULT_COMPLECT_COMPOSITION,
} from '../type/complect-composition.type';

const rowsWith = (documents: unknown): string =>
    JSON.stringify({ schemaVersion: 2, documents });
const snapshot = { schemaVersion: 2, sets: { general: { rows: [] } } };

describe('readSnapshotPeriodVariants', () => {
    it('отдаёт настройки сборки и наборы по id элемента', () => {
        const composition = {
            ...DEFAULT_COMPLECT_COMPOSITION,
            mode: ComplectModeEnum.SINGLE_CONTRACT,
            openVariantSmartId: 5002,
        };
        const period = readSnapshotPeriodVariants(
            rowsWith({
                periodVariants: {
                    composition,
                    builds: [
                        {
                            variantSmartId: 5001,
                            snapshot,
                            productRows: [{ productName: 'Гарант' }],
                        },
                        { variantSmartId: '5002', snapshot },
                    ],
                },
            }),
        );

        expect(period?.composition).toEqual(composition);
        expect([...(period?.builds ?? [])]).toEqual([
            [
                5001,
                {
                    rows: JSON.stringify(snapshot),
                    productRows: [{ productName: 'Гарант' }],
                },
            ],
            [5002, { rows: JSON.stringify(snapshot), productRows: [] }],
        ]);
    });

    it('битые записи пропускаются, остальные едут', () => {
        const period = readSnapshotPeriodVariants(
            rowsWith({
                periodVariants: {
                    composition: { openVariantSmartId: 'x' },
                    builds: [
                        null,
                        { variantSmartId: 0, snapshot },
                        { variantSmartId: 5001, snapshot: null },
                        { variantSmartId: 5002, snapshot: {} },
                        { variantSmartId: 5003, snapshot, productRows: 'x' },
                    ],
                },
            }),
        );

        expect(period?.composition).toEqual(DEFAULT_COMPLECT_COMPOSITION);
        expect([...(period?.builds.keys() ?? [])]).toEqual([5003]);
    });

    it('решения периода: кто закрыт, кто в работе и полный ли список', () => {
        const readBlock = (block: Record<string, unknown>) =>
            readSnapshotPeriodVariants(rowsWith({ periodVariants: block }));
        const decided = readBlock({
            stages: [
                { variantSmartId: 5001, stage: 'cvar_supply' },
                { variantSmartId: '5002', stage: 'cvar_rejected' },
                { variantSmartId: 0, stage: 'cvar_failed' },
                { variantSmartId: 5003, stage: 'неизвестная' },
                null,
            ],
            isComplete: true,
        });

        expect([...(decided?.closedIds ?? [])]).toEqual([5002]);
        // незнакомый код стадии решением не считается
        expect([...(decided?.activeIds ?? [])]).toEqual([5001]);
        expect(decided?.isComplete).toBe(true);
        expect(readBlock({ builds: [] })).toMatchObject({
            closedIds: new Set(),
            activeIds: new Set(),
            isComplete: false,
        });
    });

    it.each([
        ['слепка нет', null],
        ['битый JSON', '{'],
        ['слепок прежнего конструктора', rowsWith({ contractFields: {} })],
    ])('%s: набор у варианта один', (_label, rows) => {
        expect(readSnapshotPeriodVariants(rows)).toBeNull();
    });
});
