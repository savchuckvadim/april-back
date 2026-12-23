import { Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { PozvonRunService } from '../services/pozvon-run.service';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';

/**
 * Прогон прозвона по целям: разбор → запись → метка.
 *
 * Главное, что проверяем: выключенный прозвон ничего не пишет и говорит об
 * этом, `preview` не трогает Битрикс, а метка «поставлен в очередь»
 * стирается ТОЛЬКО у тех целей, по которым прозвон отработал, — упавшие
 * остаются подстраховке.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const QUEUED = 'UF_CRM_POZVON_Q';

interface Settings {
    xoStartPozvonStage?: string;
    xoStartPozvonRestartStage?: string;
    xoStartPozvonSkipStages?: string;
    xoStartBotUserIds?: string;
}

const ON: Settings = {
    xoStartPozvonStage: POZVON,
    xoStartPozvonRestartStage: DOZVON,
    xoStartBotUserIds: '643',
};

type Row = Record<string, unknown>;

const makeService = (options: {
    settings?: Settings;
    /** Ответ deal.all по фильтру. */
    deals?: (filter: Row) => Row[];
    failDealUpdate?: number;
}) => {
    const dealUpdates: Array<[number, Row]> = [];
    const companyUpdates: Array<[number, Row]> = [];
    const bitrix = {
        deal: {
            all: jest.fn((filter: Row) =>
                Promise.resolve(options.deals?.(filter) ?? []),
            ),
            get: jest.fn(() => Promise.resolve({ ID: 1 })),
            update: jest.fn((id: number | string, data: Row) => {
                dealUpdates.push([Number(id), data]);
                return Number(id) === options.failDealUpdate
                    ? Promise.reject(new Error('Bitrix 500'))
                    : Promise.resolve({});
            }),
            set: jest.fn(() => Promise.resolve({ result: 777 })),
        },
        company: {
            get: jest.fn(() => Promise.resolve({ ID: 7 })),
            update: jest.fn((id: number | string, data: Row) => {
                companyUpdates.push([Number(id), data]);
                return Promise.resolve({});
            }),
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
                    getEntityFieldByCode: (_entity: string, code: string) =>
                        code === 'op_pozvon_queued_at'
                            ? { bitrixId: 'POZVON_Q' }
                            : undefined,
                    getTimezone: () => 'Europe/Moscow',
                },
            }),
        ),
    } as unknown as PBXService;
    const appSettings = {
        resolve: jest.fn(() => Promise.resolve(options.settings ?? ON)),
    } as unknown as PortalAppSettingsService;
    const service = new PozvonRunService(
        pbxService,
        new PozvonSettingsReader(appSettings),
    );
    const stagesOf = (id: number): unknown[] =>
        dealUpdates
            .filter(([dealId]) => dealId === id)
            .map(([, data]) => data.STAGE_ID);
    const markerCleared = (kind: 'company' | 'deal', id: number): boolean =>
        (kind === 'company' ? companyUpdates : dealUpdates).some(
            ([entityId, data]) => entityId === id && data[QUEUED] === '',
        );
    return {
        service,
        bitrix,
        dealUpdates,
        companyUpdates,
        stagesOf,
        markerCleared,
    };
};

/** Основные компании 77: в прозвоне — 10, свежая в «Переговорах» — 11. */
const company77 = (filter: Row): Row[] =>
    '=COMPANY_ID' in filter
        ? [
              {
                  ID: 10,
                  STAGE_ID: POZVON,
                  COMPANY_ID: '77',
                  ASSIGNED_BY_ID: '643',
              },
              {
                  ID: 11,
                  STAGE_ID: 'C97:PREPARATION',
                  COMPANY_ID: '77',
                  ASSIGNED_BY_ID: '5',
              },
          ]
        : [];

describe('PozvonRunService', () => {
    let errors: string[];

    beforeEach(() => {
        errors = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            (message: unknown) => {
                errors.push(String(message));
            },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('прозвон выключен — ничего не пишет, тревожит и стирает метки, чтобы не досылать', async () => {
        const { service, bitrix, markerCleared } = makeService({
            settings: {},
        });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            {
                label: 'окно',
                clearMarkers: true,
            },
        );
        expect(result.plan.warning).toContain('выключен');
        expect(bitrix.deal.all).not.toHaveBeenCalled();
        expect(errors.join(' ')).toContain('прозвон выключен');
        expect(markerCleared('company', 77)).toBe(true);
    });

    it('preview разбирает, но в Битрикс не пишет', async () => {
        const { service, bitrix } = makeService({ deals: company77 });
        const plan = await service.preview('gsr.bitrix24.ru', [
            { companyId: 77 },
        ]);
        expect(plan.toRestart).toBe(1);
        expect(plan.rows[0].extraDealIds).toEqual([11]);
        expect(bitrix.deal.update).not.toHaveBeenCalled();
        expect(bitrix.company.update).not.toHaveBeenCalled();
    });

    it('перезапуск: дубль в «Дубль», сделка робота по кругу, компания на бота, метка стёрта', async () => {
        const { service, stagesOf, companyUpdates, markerCleared } =
            makeService({
                deals: company77,
            });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            {
                label: 'окно',
                clearMarkers: true,
            },
        );
        expect(stagesOf(11)).toEqual(['C97:DUPLICATE']);
        expect(stagesOf(10)).toEqual([DOZVON, POZVON]);
        expect(
            companyUpdates.some(
                ([id, data]) => id === 77 && data.ASSIGNED_BY_ID === '643',
            ),
        ).toBe(true);
        expect(result.settled).toEqual([{ companyId: 77 }]);
        expect(markerCleared('company', 77)).toBe(true);
    });

    it('отправка упала — цель в failed, метка остаётся для подстраховки', async () => {
        const { service, markerCleared } = makeService({
            deals: filter =>
                '=COMPANY_ID' in filter
                    ? [
                          {
                              ID: 20,
                              STAGE_ID: 'C97:COLD',
                              COMPANY_ID: '88',
                              ASSIGNED_BY_ID: '5',
                          },
                      ]
                    : [],
            failDealUpdate: 20,
        });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 88 }],
            {
                label: 'окно',
                clearMarkers: true,
            },
        );
        expect(result.failed).toEqual([{ companyId: 88 }]);
        expect(result.settled).toEqual([]);
        expect(markerCleared('company', 88)).toBe(false);
    });

    it('сделка «Продаж» без компании — не трогаем, но метку стираем: делать нечего', async () => {
        const { service, stagesOf, markerCleared } = makeService({
            deals: filter =>
                '=ID' in filter
                    ? [
                          {
                              ID: 600,
                              COMPANY_ID: '0',
                              CATEGORY_ID: '0',
                              STAGE_ID: 'NEW',
                              CLOSED: 'N',
                          },
                      ]
                    : [],
        });
        const result = await service.run('gsr.bitrix24.ru', [{ dealId: 600 }], {
            label: 'окно',
            clearMarkers: true,
        });
        expect(stagesOf(600).filter(stage => stage !== undefined)).toEqual([]);
        expect(result.settled).toEqual([{ dealId: 600 }]);
        expect(markerCleared('deal', 600)).toBe(true);
    });

    it('«перезапустить всех»: ушедшего из прозвона не отправляет и меток не трогает', async () => {
        const { service, dealUpdates, companyUpdates } = makeService({
            deals: filter =>
                '=COMPANY_ID' in filter
                    ? [
                          {
                              ID: 30,
                              STAGE_ID: 'C97:PREPARATION',
                              COMPANY_ID: '99',
                              ASSIGNED_BY_ID: '5',
                          },
                      ]
                    : [],
        });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 99 }],
            {
                label: 'пачка 1/1',
                restartOnly: true,
            },
        );
        expect(result.plan.skipped).toBe(1);
        expect(dealUpdates).toEqual([]);
        expect(companyUpdates).toEqual([]);
    });

    it('промежуточной стадии нет — перезапуск пропущен с тревогой', async () => {
        const { service, stagesOf } = makeService({
            settings: { xoStartPozvonStage: POZVON, xoStartBotUserIds: '643' },
            deals: company77,
        });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            { label: 'окно' },
        );
        expect(stagesOf(10)).toEqual([]);
        expect(result.plan.warning).toContain('промежуточная стадия');
        expect(errors.join(' ')).toContain('промежуточная стадия');
    });
});
