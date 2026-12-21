import { Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx/pbx.service';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { PozvonRunService } from '../services/pozvon/pozvon-run.service';

/**
 * Прогон прозвона целиком: разбор → запись.
 *
 * Главное, что проверяем: прозвон с НЕзаданной стадией не делает ничего и
 * говорит об этом словами, а `preview` не пишет в Битрикс вовсе.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';

interface Settings {
    xoStartPozvonStage?: string;
    xoStartPozvonRestartStage?: string;
    xoStartPozvonSkipStages?: string;
    xoStartBotUserIds?: string;
}

const makeService = (options?: {
    settings?: Settings;
    deals?: Array<Record<string, unknown>>;
}) => {
    const dealUpdates: Array<[number | string, Record<string, unknown>]> = [];
    const dealSets: Array<Record<string, unknown>> = [];
    const deals = options?.deals ?? [];

    const bitrix = {
        deal: {
            all: jest.fn(() => Promise.resolve(deals)),
            get: jest.fn(() => Promise.resolve({ ID: 1 })),
            update: jest.fn(
                (id: number | string, data: Record<string, unknown>) => {
                    dealUpdates.push([id, data]);
                    return Promise.resolve({});
                },
            ),
            set: jest.fn((data: Record<string, unknown>) => {
                dealSets.push(data);
                return Promise.resolve({ result: 777 });
            }),
        },
        company: {
            get: jest.fn(() => Promise.resolve({ ID: 7 })),
            update: jest.fn(() => Promise.resolve({})),
        },
    };
    const pbxService = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix,
                PortalModel: {
                    getDealCategoryByCode: () => ({
                        bitrixId: '97',
                        stages: [
                            { code: 'sales_duplicate', bitrixId: 'DUPLICATE' },
                        ],
                    }),
                    getEntityFieldByCode: () => undefined,
                    getTimezone: () => 'Europe/Moscow',
                },
            }),
        ),
    } as unknown as PBXService;
    const appSettings = {
        resolve: jest.fn(() =>
            Promise.resolve({
                xoStartPozvonStage: POZVON,
                xoStartPozvonRestartStage: DOZVON,
                xoStartPozvonSkipStages: '',
                xoStartBotUserIds: '643',
                ...(options?.settings ?? {}),
            }),
        ),
    } as unknown as PortalAppSettingsService;

    return {
        service: new PozvonRunService(pbxService, appSettings),
        dealUpdates,
        dealSets,
    };
};

describe('PozvonRunService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('стадия прозвона не задана — ничего не делаем и объясняем словами', async () => {
        const { service, dealUpdates } = makeService({
            settings: { xoStartPozvonStage: '' },
        });

        const res = await service.run('gsr.bitrix24.ru', {}, 'write');

        expect(res.total).toBe(0);
        expect(res.warning).toContain('выключен');
        expect(dealUpdates).toEqual([]);
    });

    it('клиентов нет — пустой прогон с пояснением', async () => {
        const { service } = makeService({ deals: [] });

        const res = await service.run('gsr.bitrix24.ru', {}, 'write');

        expect(res.total).toBe(0);
        expect(res.warning).toContain('не нашлось');
    });

    it('preview считает, но в Битрикс не пишет', async () => {
        const { service, dealUpdates, dealSets } = makeService({
            deals: [
                {
                    ID: 20,
                    STAGE_ID: POZVON,
                    COMPANY_ID: '77',
                    ASSIGNED_BY_ID: '643',
                },
            ],
        });

        const res = await service.run('gsr.bitrix24.ru', {}, 'preview');

        expect(res.mode).toBe('preview');
        expect(res.total).toBe(1);
        expect(res.toRestart).toBe(1);
        expect(dealUpdates).toEqual([]);
        expect(dealSets).toEqual([]);
    });

    it('write перезапускает клиента из стадии прозвона двумя шагами', async () => {
        const { service, dealUpdates } = makeService({
            deals: [
                {
                    ID: 20,
                    STAGE_ID: POZVON,
                    COMPANY_ID: '77',
                    ASSIGNED_BY_ID: '643',
                },
            ],
        });

        const res = await service.run('gsr.bitrix24.ru', {}, 'write');

        expect(res.toRestart).toBe(1);
        const stages = dealUpdates.map(([, f]) => String(f.STAGE_ID));
        expect(stages).toEqual([DOZVON, POZVON]);
    }, 20_000);

    it('промежуточной стадии нет — перезапуск пропущен с пояснением', async () => {
        const { service, dealUpdates } = makeService({
            settings: { xoStartPozvonRestartStage: '' },
            deals: [
                {
                    ID: 20,
                    STAGE_ID: POZVON,
                    COMPANY_ID: '77',
                    ASSIGNED_BY_ID: '643',
                },
            ],
        });

        const res = await service.run('gsr.bitrix24.ru', {}, 'write');

        expect(res.warning).toContain('Перезапуск пропущен');
        expect(dealUpdates).toEqual([]);
    });
});
