import { normalizeDataImportSettings } from '../services/data-import-settings.resolver';
import { dataImportPercent } from '../session/data-import-progress.util';

describe('normalizeDataImportSettings', () => {
    it('значения в границах проходят как есть', () => {
        expect(
            normalizeDataImportSettings({
                dataImportBatchSize: 50,
                dataImportBatchPauseMs: 3000,
                dataImportMaxParallel: 3,
                dataImportMaxRows: 20000,
            }),
        ).toEqual({
            batchSize: 50,
            pauseMs: 3000,
            maxParallel: 3,
            maxRows: 20000,
        });
    });

    it('мусор и выход за границы поджимаются: пачка ≤ 50, параллельность ≥ 1', () => {
        expect(
            normalizeDataImportSettings({
                dataImportBatchSize: 500,
                dataImportBatchPauseMs: -5,
                dataImportMaxParallel: 0,
                dataImportMaxRows: 'abc',
            }),
        ).toEqual({
            batchSize: 50,
            pauseMs: 0,
            maxParallel: 1,
            maxRows: 20000,
        });
    });
});

describe('dataImportPercent', () => {
    it('поиск — до 85 %, дозапросы — остаток; 100 % не выдаётся до сохранения итога', () => {
        expect(
            dataImportPercent({
                phase: 'search',
                done: 0,
                total: 10,
                requests: 0,
            }),
        ).toBe(0);
        expect(
            dataImportPercent({
                phase: 'search',
                done: 5,
                total: 10,
                requests: 1,
            }),
        ).toBe(42);
        expect(
            dataImportPercent({
                phase: 'enrich',
                done: 1,
                total: 1,
                requests: 9,
            }),
        ).toBe(97);
        expect(
            dataImportPercent({
                phase: 'companies',
                done: 1,
                total: 1,
                requests: 9,
            }),
        ).toBe(99);
    });
});
