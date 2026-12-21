import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { KpiSheetAdminController } from '../kpi-sheet.admin.controller';
import {
    KpiSheetDomainDto,
    KpiSheetStatusQueryDto,
    KpiSheetWriteDto,
} from '../dto/kpi-sheet-request.dto';

const DOMAIN = 'alfacentr.bitrix24.ru';

const errorsOf = async (
    cls: new () => object,
    plain: Record<string, unknown>,
): Promise<string[]> =>
    (await validate(plainToInstance(cls, plain))).map(error => error.property);

describe('KpiSheetAdminController', () => {
    const setup = () => {
        const statuses = {
            status: jest.fn(() => Promise.resolve({ days: [] })),
            list: jest.fn(() => Promise.resolve({ portals: [] })),
        };
        const checks = { check: jest.fn(() => Promise.resolve({ ok: true })) };
        const jobs = {
            write: jest.fn(() => Promise.resolve({ status: 'queued' })),
        };
        return {
            controller: new KpiSheetAdminController(
                statuses as never,
                checks as never,
                jobs as never,
            ),
            statuses,
            checks,
            jobs,
        };
    };

    it('доступ — только суперпользователь', () => {
        expect(Reflect.getMetadata(ROLES_KEY, KpiSheetAdminController)).toEqual(
            [Role.SUPER_USER],
        );
    });

    it('ручки передают портал и период сервисам; пустые края не передаются', async () => {
        const { controller, statuses, checks, jobs } = setup();
        await controller.status({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-21',
        });
        await controller.list();
        await controller.check({ domain: DOMAIN });
        await controller.write({ domain: DOMAIN });
        await controller.write({
            domain: DOMAIN,
            from: '2026-12-18',
            to: '2026-12-20',
        });
        expect(statuses.status).toHaveBeenCalledWith(
            DOMAIN,
            '2026-12-01',
            '2026-12-21',
        );
        expect(statuses.list).toHaveBeenCalled();
        expect(checks.check).toHaveBeenCalledWith(DOMAIN);
        expect(jobs.write).toHaveBeenNthCalledWith(1, { domain: DOMAIN });
        expect(jobs.write).toHaveBeenNthCalledWith(2, {
            domain: DOMAIN,
            from: '2026-12-18',
            to: '2026-12-20',
        });
    });

    it('DTO: домен обрезается и в нижний регистр, дни — по шаблону', async () => {
        const dto = plainToInstance(KpiSheetDomainDto, {
            domain: '  AlfaCentr.Bitrix24.ru ',
        });
        expect(dto.domain).toBe(DOMAIN);
        expect(await errorsOf(KpiSheetDomainDto, {})).toEqual(['domain']);
        expect(
            await errorsOf(KpiSheetStatusQueryDto, {
                domain: DOMAIN,
                from: '2026-13-01',
                to: '20.12.2026',
            }),
        ).toEqual(['from', 'to']);
        expect(await errorsOf(KpiSheetWriteDto, { domain: DOMAIN })).toEqual(
            [],
        );
        expect(
            await errorsOf(KpiSheetWriteDto, {
                domain: DOMAIN,
                from: '2026-12-18',
                to: '2026-12-20',
            }),
        ).toEqual([]);
        expect(
            await errorsOf(KpiSheetWriteDto, { domain: DOMAIN, from: 'вчера' }),
        ).toEqual(['from']);
    });
});
