import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { KpiDayStoreAdminController } from '../kpi-day-store.admin.controller';
import {
    KpiDayStorePeriodDto,
    KpiDayStoreResyncDto,
} from '../dto/kpi-day-store-period.dto';

const DOMAIN = 'april-garant.bitrix24.ru';

describe('KpiDayStoreAdminController', () => {
    const setup = () => {
        const statuses = {
            status: jest.fn(() => Promise.resolve({ days: [] })),
        };
        const jobs = {
            backfill: jest.fn(() => Promise.resolve({ status: 'queued' })),
            resync: jest.fn(() => Promise.resolve({ status: 'queued' })),
        };
        return {
            controller: new KpiDayStoreAdminController(
                statuses as never,
                jobs as never,
            ),
            statuses,
            jobs,
        };
    };
    const period = { domain: DOMAIN, from: '2026-12-01', to: '2026-12-14' };

    it('ручки только передают портал, период и force сервисам', async () => {
        const { controller, statuses, jobs } = setup();
        await controller.status(period);
        await controller.backfill(period);
        await controller.resync({ ...period, force: true });
        expect(statuses.status).toHaveBeenCalledWith(
            DOMAIN,
            '2026-12-01',
            '2026-12-14',
        );
        expect(jobs.backfill).toHaveBeenCalledWith(period);
        expect(jobs.resync).toHaveBeenCalledWith({ ...period, force: true });
    });

    it('перечитка без force — force = false', async () => {
        const { controller, jobs } = setup();
        await controller.resync(period);
        expect(jobs.resync).toHaveBeenCalledWith({ ...period, force: false });
    });

    it('доступ — только суперпользователь', () => {
        const roles: unknown = Reflect.getMetadata(
            ROLES_KEY,
            KpiDayStoreAdminController,
        );
        expect(roles).toEqual([Role.SUPER_USER]);
    });
});

describe('KpiDayStorePeriodDto', () => {
    const errorsOf = async (from: string, to: string): Promise<string[]> =>
        (
            await validate(
                plainToInstance(KpiDayStorePeriodDto, {
                    domain: DOMAIN,
                    from,
                    to,
                }),
            )
        ).map(error => error.property);

    it('домен приводится к нижнему регистру, дни — YYYY-MM-DD', async () => {
        const dto = plainToInstance(KpiDayStorePeriodDto, {
            domain: ' April-Garant.Bitrix24.ru ',
            from: '2026-12-01',
            to: '2026-12-14',
        });
        expect(await validate(dto)).toEqual([]);
        expect(dto.domain).toBe(DOMAIN);
    });

    it('дата не в формате дня — ошибка валидации', async () => {
        expect(await errorsOf('01.12.2026', '2026-12-14')).toEqual(['from']);
    });

    it('годы только 2020–2100: 9999-12-31 и 2019 отклоняются', async () => {
        expect(await errorsOf('2026-12-01', '9999-12-31')).toEqual(['to']);
        expect(await errorsOf('2019-12-31', '2026-01-01')).toEqual(['from']);
        expect(await errorsOf('2020-01-01', '2100-12-31')).toEqual([]);
        expect(await errorsOf('2026-13-01', '2026-12-32')).toEqual([
            'from',
            'to',
        ]);
    });

    it('перечитка: force — необязательный флаг', async () => {
        const ok = plainToInstance(KpiDayStoreResyncDto, {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-14',
            force: true,
        });
        expect(await validate(ok)).toEqual([]);
        const bad = plainToInstance(KpiDayStoreResyncDto, {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-14',
            force: 'да',
        });
        expect((await validate(bad)).map(error => error.property)).toEqual([
            'force',
        ]);
    });
});
