import { Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { PozvonRunService } from '../services/pozvon-run.service';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';
import {
    FakeBitrixOptions,
    fakeBitrix,
    fakePortal,
    FakeRow,
} from './fixtures/fake-bitrix';

/**
 * Прогон прозвона по целям: разбор → запись → метка.
 *
 * Главное: выключенный прозвон ничего не пишет и говорит об этом, `preview`
 * не трогает Битрикс, а метка «поставлен в очередь» стирается ТОЛЬКО у тех
 * целей, по которым прозвон отработал, — упавшие остаются подстраховке.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const MARK = '2026-12-23T09:00:00+03:00';

const ON = {
    xoStartPozvonStage: POZVON,
    xoStartPozvonRestartStage: DOZVON,
    xoStartBotUserIds: '643',
};

/** Смарты на портале не установлены. */
const noSmart = { resolveInfo: jest.fn(() => Promise.resolve(null)) };

const make = (
    data: FakeBitrixOptions,
    settings: Record<string, unknown> = ON,
) => {
    const fake = fakeBitrix(data);
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({ bitrix: fake.bitrix, PortalModel: fakePortal() }),
        ),
    } as unknown as PBXService;
    const appSettings = {
        resolve: jest.fn(() => Promise.resolve(settings)),
    } as unknown as PortalAppSettingsService;
    return {
        fake,
        service: new PozvonRunService(
            pbx,
            new PozvonSettingsReader(appSettings),
            noSmart as unknown as PbxPresentationSmartService,
            noSmart as unknown as PbxZprSmartService,
        ),
    };
};

/** Компания 77 с меткой: в прозвоне — 10, свежая в «Переговорах» — 11. */
const client77: FakeRow[] = [
    {
        ID: 10,
        STAGE_ID: POZVON,
        COMPANY_ID: '77',
        CATEGORY_ID: '97',
        ASSIGNED_BY_ID: '643',
    },
    {
        ID: 11,
        STAGE_ID: 'C97:PREPARATION',
        COMPANY_ID: '77',
        CATEGORY_ID: '97',
        ASSIGNED_BY_ID: '5',
    },
];
const company77: FakeRow[] = [
    { ID: 77, ASSIGNED_BY_ID: '5', UF_CRM_POZVON_Q: MARK },
];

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

    it('прозвон выключен — сделок не трогает, тревожит и стирает метки, чтобы не досылать', async () => {
        const { fake, service } = make(
            { deals: client77, companies: company77 },
            {},
        );
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            {
                label: 'окно',
                clearMarkers: true,
            },
        );
        expect(result.plan.warning).toContain('выключен');
        expect(fake.writes.filter(write => write.entity === 'deal')).toEqual(
            [],
        );
        expect(errors.join(' ')).toContain('прозвон выключен');
        expect(fake.company(77)?.UF_CRM_POZVON_Q).toBe('');
    });

    it('preview разбирает, но в Битрикс не пишет', async () => {
        const { fake, service } = make({
            deals: client77,
            companies: company77,
        });
        const plan = await service.preview('gsr.bitrix24.ru', [
            { companyId: 77 },
        ]);
        expect(plan.toRestart).toBe(1);
        expect(plan.rows[0].extraDealIds).toEqual([11]);
        expect(fake.writes).toEqual([]);
    });

    it('перезапуск: дубль в «Дубль», сделка робота по кругу, компания на бота, метка стёрта', async () => {
        const { fake, service } = make({
            deals: client77,
            companies: company77,
        });
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            {
                label: 'окно',
                clearMarkers: true,
            },
        );
        expect(fake.stageHistory.get(11)).toEqual(['C97:DUPLICATE']);
        expect(fake.stageHistory.get(10)).toEqual([DOZVON, POZVON]);
        expect(fake.company(77)?.ASSIGNED_BY_ID).toBe('643');
        expect(fake.company(77)?.UF_CRM_POZVON_Q).toBe('');
        expect(result.settled).toEqual([{ companyId: 77 }]);
    });

    it('отправка не записалась — цель в failed, метка остаётся для подстраховки', async () => {
        const { fake, service } = make({
            deals: [
                {
                    ID: 20,
                    STAGE_ID: 'C97:COLD',
                    COMPANY_ID: '88',
                    CATEGORY_ID: '97',
                },
            ],
            companies: [{ ID: 88, UF_CRM_POZVON_Q: MARK }],
            rollbackIf: command => command.id === 20,
            failSingleIf: command => command.id === 20,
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
        expect(fake.company(88)?.UF_CRM_POZVON_Q).toBe(MARK);
    });

    it('сделка «Продаж» без компании — не трогаем, но метку стираем: делать нечего', async () => {
        const { fake, service } = make({
            deals: [
                {
                    ID: 600,
                    COMPANY_ID: '0',
                    CATEGORY_ID: '0',
                    STAGE_ID: 'NEW',
                    UF_CRM_POZVON_Q: MARK,
                },
            ],
        });
        const result = await service.run('gsr.bitrix24.ru', [{ dealId: 600 }], {
            label: 'окно',
            clearMarkers: true,
        });
        expect(fake.deal(600)?.STAGE_ID).toBe('NEW');
        expect(fake.deal(600)?.UF_CRM_POZVON_Q).toBe('');
        expect(result.settled).toEqual([{ dealId: 600 }]);
    });

    it('«перезапустить всех»: ушедшего из прозвона не отправляет и метки не трогает', async () => {
        const { fake, service } = make({
            deals: [
                {
                    ID: 30,
                    STAGE_ID: 'C97:PREPARATION',
                    COMPANY_ID: '99',
                    CATEGORY_ID: '97',
                },
            ],
            companies: [{ ID: 99, UF_CRM_POZVON_Q: MARK }],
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
        expect(fake.writes).toEqual([]);
    });

    it('промежуточной стадии нет — перезапуск пропущен с тревогой', async () => {
        const { fake, service } = make(
            { deals: client77, companies: company77 },
            { xoStartPozvonStage: POZVON, xoStartBotUserIds: '643' },
        );
        const result = await service.run(
            'gsr.bitrix24.ru',
            [{ companyId: 77 }],
            { label: 'окно' },
        );
        expect(fake.stageHistory.get(10)).toBeUndefined();
        expect(result.plan.warning).toContain('промежуточная стадия');
        expect(errors.join(' ')).toContain('промежуточная стадия');
    });
});
