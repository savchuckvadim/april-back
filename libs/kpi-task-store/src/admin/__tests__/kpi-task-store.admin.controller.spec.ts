import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { KpiTaskStoreAdminController } from '../kpi-task-store.admin.controller';
import {
    KpiTaskStoreDomainDto,
    KpiTaskStoreReloadDto,
} from '../dto/kpi-task-store-request.dto';

const DOMAIN = 'april-garant.bitrix24.ru';

describe('KpiTaskStoreAdminController', () => {
    const setup = () => {
        const statuses = {
            status: jest.fn(() => Promise.resolve({ domain: DOMAIN })),
        };
        const jobs = {
            reload: jest.fn(() => Promise.resolve({ status: 'queued' })),
        };
        return {
            controller: new KpiTaskStoreAdminController(
                statuses as never,
                jobs as never,
            ),
            statuses,
            jobs,
        };
    };

    it('состояние: передаёт домен сервису, Битрикс не трогается', async () => {
        const { controller, statuses } = setup();
        await controller.status({ domain: DOMAIN });
        expect(statuses.status).toHaveBeenCalledWith(DOMAIN);
    });

    it('перечитка: ставит джобу через сервис с доменом и тем, что перечитать', async () => {
        const { controller, jobs } = setup();
        await controller.reload({ domain: DOMAIN, scope: 'full' });
        await controller.reload({ domain: DOMAIN, scope: 'open' });
        expect(jobs.reload).toHaveBeenNthCalledWith(1, {
            domain: DOMAIN,
            scope: 'full',
        });
        expect(jobs.reload).toHaveBeenNthCalledWith(2, {
            domain: DOMAIN,
            scope: 'open',
        });
    });

    it('Swagger: 400 у состояния — только «домен не задан» (поля «что перечитать» у него нет), у перечитки — и про full/open', () => {
        const badRequestOf = (
            name: 'status' | 'reload',
        ): string | undefined => {
            const handler = Reflect.get(
                KpiTaskStoreAdminController.prototype,
                name,
            ) as object;
            const responses = Reflect.getMetadata(
                DECORATORS.API_RESPONSE,
                handler,
            ) as Record<string, { description?: string }> | undefined;
            return responses?.['400']?.description;
        };
        expect(badRequestOf('status')).toBe('Домен не задан.');
        expect(badRequestOf('reload')).toContain('не full и не open');
    });

    it('доступ — только суперпользователь', () => {
        const roles: unknown = Reflect.getMetadata(
            ROLES_KEY,
            KpiTaskStoreAdminController,
        );
        expect(roles).toEqual([Role.SUPER_USER]);
    });
});

describe('DTO хранилища задач', () => {
    it('домен обрезается и приводится к нижнему регистру; пустой — ошибка', async () => {
        const dto = plainToInstance(KpiTaskStoreDomainDto, {
            domain: ' April-Garant.Bitrix24.ru ',
        });
        expect(await validate(dto)).toEqual([]);
        expect(dto.domain).toBe(DOMAIN);
        const empty = plainToInstance(KpiTaskStoreDomainDto, { domain: '  ' });
        expect((await validate(empty)).map(error => error.property)).toEqual([
            'domain',
        ]);
    });

    it('перечитка: только full или open', async () => {
        const errorsOf = async (scope: unknown): Promise<string[]> =>
            (
                await validate(
                    plainToInstance(KpiTaskStoreReloadDto, {
                        domain: DOMAIN,
                        scope,
                    }),
                )
            ).map(error => error.property);
        expect(await errorsOf('full')).toEqual([]);
        expect(await errorsOf('open')).toEqual([]);
        expect(await errorsOf('delta')).toEqual(['scope']);
        expect(await errorsOf(undefined)).toEqual(['scope']);
        expect(await errorsOf(1)).toEqual(['scope']);
    });
});
