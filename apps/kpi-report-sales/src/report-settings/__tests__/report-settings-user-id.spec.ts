import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PLAN_CONFIG_SENTINEL_BX_USER_ID } from '../../plans/constants/plan-indicators.const';
import { PLAN_STATE_SENTINEL_BX_USER_ID } from '../../plans/by-day/constants/plan-days.const';
import {
    ReportFilterGetRequestDto,
    ReportFilterSaveRequestDto,
} from '../dto/report-filter.dto';
import {
    UiSettingsGetRequestDto,
    UiSettingsSaveRequestDto,
} from '../dto/ui-settings.dto';
import { ReportSettingsService } from '../report-settings.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const INT_MAX = 2_147_483_647;

/** Строки-сентинели портала в report_settings — их userId недостижим. */
const SENTINELS = [
    PLAN_CONFIG_SENTINEL_BX_USER_ID,
    PLAN_STATE_SENTINEL_BX_USER_ID.sync,
    -2,
    PLAN_STATE_SENTINEL_BX_USER_ID.journal,
];

/** Тела — через тот же глобальный ValidationPipe, что в bootstrap. */
const pipe = createGlobalValidationPipe();
const parse = <T>(metatype: new () => T, value: object): Promise<T> =>
    pipe.transform(value, { type: 'body', metatype }) as Promise<T>;

const FILTER = {
    version: 2,
    actions: [],
    dates: { mode: 'month' },
    selection: null,
    legacyUserIds: null,
};

/** Все ручки, пишущие или читающие строку пользователя report_settings. */
const BODIES: [string, new () => object, Record<string, unknown>][] = [
    ['ui-settings/get', UiSettingsGetRequestDto, { domain: DOMAIN }],
    [
        'ui-settings/save',
        UiSettingsSaveRequestDto,
        { domain: DOMAIN, settings: '{}' },
    ],
    [
        'filter/get и filter/reset',
        ReportFilterGetRequestDto,
        { domain: DOMAIN },
    ],
    [
        'filter/save',
        ReportFilterSaveRequestDto,
        { domain: DOMAIN, filter: FILTER },
    ],
];

describe('report_settings: строки-сентинели планов недостижимы ручками настроек пользователя', () => {
    it.each(BODIES)(
        '%s: userId 0 и отрицательные (сентинели), дробный и больше 2³¹ − 1 — 400',
        async (_route, metatype, body) => {
            for (const userId of [...SENTINELS, 1.5, INT_MAX + 1]) {
                await expect(
                    parse(metatype, { ...body, userId }),
                ).rejects.toBeInstanceOf(BadRequestException);
            }
        },
    );

    it.each(BODIES)(
        '%s: настоящий Bitrix ID (и строкой, как шлёт фронт) — проходит',
        async (_route, metatype, body) => {
            await expect(
                parse(metatype, { ...body, userId: 447 }),
            ).resolves.toMatchObject({ userId: 447 });
            await expect(
                parse(metatype, { ...body, userId: '447' }),
            ).resolves.toMatchObject({ userId: 447 });
            await expect(
                parse(metatype, { ...body, userId: INT_MAX }),
            ).resolves.toMatchObject({ userId: INT_MAX });
        },
    );

    it('сервис — вторая линия: сентинель в обход DTO — 400 без обращения к базе', async () => {
        const prisma = {
            portal: { findFirst: jest.fn().mockResolvedValue({ id: 7n }) },
            report_settings: {
                findFirst: jest.fn().mockResolvedValue({ id: 1n }),
                update: jest.fn(),
                create: jest.fn(),
            },
        };
        const service = new ReportSettingsService(prisma as never);

        for (const userId of SENTINELS) {
            await expect(
                service.saveUiSettings(DOMAIN, userId, '{}'),
            ).rejects.toBeInstanceOf(BadRequestException);
            await expect(
                service.getUiSettings(DOMAIN, userId),
            ).rejects.toBeInstanceOf(BadRequestException);
            await expect(
                service.resetFilter(DOMAIN, userId),
            ).rejects.toBeInstanceOf(BadRequestException);
        }
        expect(prisma.portal.findFirst).not.toHaveBeenCalled();
        expect(prisma.report_settings.update).not.toHaveBeenCalled();
        expect(prisma.report_settings.create).not.toHaveBeenCalled();

        await service.saveUiSettings(DOMAIN, 447, '{}');
        expect(prisma.report_settings.findFirst).toHaveBeenCalledWith({
            where: { portalId: 7, bxUserId: 447 },
        });
        expect(prisma.report_settings.update).toHaveBeenCalledTimes(1);
    });
});
