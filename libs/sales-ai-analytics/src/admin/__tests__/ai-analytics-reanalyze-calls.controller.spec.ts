import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
    GUARDS_METADATA,
    METHOD_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { JwtAuthGuard, Role, RolesGuard } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { AI_ANALYTICS_ADMIN_PATH } from '../controllers/admin-controller.const';
import {
    AI_ANALYTICS_REANALYZE_ROUTES,
    AiAnalyticsReanalyzeAdminController,
} from '../controllers/reanalyze.admin.controller';
import type { AiAnalyticsReanalyzeCallTypeDto } from '../dto/ai-analytics-reanalyze-call-type.dto';
import { SalesAiAnalyticsAdminModule } from '../sales-ai-analytics-admin.module';

/**
 * Ручки переразбора по списку: POST reanalyze-calls и GET
 * reanalyze-calls-status в том же контроллере, что переразбор истории —
 * те же гарды и роль SUPER_USER, тот же путь admin/ai-analytics, только в
 * admin-модуле; тело и запрос уходят в сервис списка, ответ — как есть.
 */
function handlerOf(method: string): object {
    return Object.getOwnPropertyDescriptor(
        AiAnalyticsReanalyzeAdminController.prototype,
        method,
    )?.value as object;
}

describe('ручки переразбора по списку: reanalyze-calls, reanalyze-calls-status', () => {
    it('пути и методы; гарды JwtAuthGuard + RolesGuard и роль SUPER_USER — как у соседних ручек', () => {
        expect(
            Reflect.getMetadata(
                PATH_METADATA,
                AiAnalyticsReanalyzeAdminController,
            ),
        ).toBe(AI_ANALYTICS_ADMIN_PATH);
        expect(
            Reflect.getMetadata(
                GUARDS_METADATA,
                AiAnalyticsReanalyzeAdminController,
            ),
        ).toEqual([JwtAuthGuard, RolesGuard]);
        expect(
            Reflect.getMetadata(ROLES_KEY, AiAnalyticsReanalyzeAdminController),
        ).toEqual([Role.SUPER_USER]);

        const run = handlerOf('runCalls');
        expect(Reflect.getMetadata(PATH_METADATA, run)).toBe('reanalyze-calls');
        expect(Reflect.getMetadata(METHOD_METADATA, run)).toBe(
            RequestMethod.POST,
        );
        const status = handlerOf('callsStatus');
        expect(Reflect.getMetadata(PATH_METADATA, status)).toBe(
            'reanalyze-calls-status',
        );
        expect(Reflect.getMetadata(METHOD_METADATA, status)).toBe(
            RequestMethod.GET,
        );
        expect(new Set(Object.values(AI_ANALYTICS_REANALYZE_ROUTES)).size).toBe(
            4,
        );
        // Свои гарды на методах не перекрывают гарды контроллера.
        expect(Reflect.getMetadata(GUARDS_METADATA, run)).toBeUndefined();
        expect(Reflect.getMetadata(ROLES_KEY, run)).toBeUndefined();
    });

    it('контроллер только в admin-модуле (apps/admin)', () => {
        expect(
            Reflect.getMetadata('controllers', SalesAiAnalyticsAdminModule),
        ).toContain(AiAnalyticsReanalyzeAdminController);
    });

    it('запуск передаёт в сервис списка только заданные поля и отдаёт ответ как есть', async () => {
        const answer = {
            domain: 'garantservisvoronezh.bitrix24.ru',
            runKey: 'list:3f9a1c0b7d2e',
            transcriptionIds: ['71869'],
            dryRun: false,
            dispatched: true,
            jobId: 'job',
            reason: null,
            quota: 300,
        };
        const period = { run: jest.fn(), status: jest.fn() };
        const list = {
            run: jest.fn().mockResolvedValue(answer),
            status: jest.fn().mockResolvedValue({ run: null }),
        };
        const controller = new AiAnalyticsReanalyzeAdminController(
            period as never,
            list as never,
        );

        await expect(
            controller.runCalls({
                domain: 'garantservisvoronezh.bitrix24.ru',
                transcriptionIds: ['71869'],
            }),
        ).resolves.toBe(answer);
        expect(list.run).toHaveBeenCalledWith({
            domain: 'garantservisvoronezh.bitrix24.ru',
            transcriptionIds: ['71869'],
        });

        await controller.runCalls({
            domain: 'garantservisvoronezh.bitrix24.ru',
            transcriptionIds: ['71869'],
            quota: 5,
            dryRun: true,
        });
        expect(list.run).toHaveBeenLastCalledWith({
            domain: 'garantservisvoronezh.bitrix24.ru',
            transcriptionIds: ['71869'],
            quota: 5,
            dryRun: true,
        });

        const callTypes: AiAnalyticsReanalyzeCallTypeDto[] = [
            { transcriptionId: '71869', callType: 'cold' },
        ];
        await controller.runCalls({
            domain: 'garantservisvoronezh.bitrix24.ru',
            transcriptionIds: ['71869'],
            callTypes,
        });
        expect(list.run).toHaveBeenLastCalledWith({
            domain: 'garantservisvoronezh.bitrix24.ru',
            transcriptionIds: ['71869'],
            callTypes,
        });

        await expect(
            controller.callsStatus({
                domain: 'garantservisvoronezh.bitrix24.ru',
                runKey: 'list:3f9a1c0b7d2e',
            }),
        ).resolves.toEqual({ run: null });
        expect(list.status).toHaveBeenCalledWith(
            'garantservisvoronezh.bitrix24.ru',
            'list:3f9a1c0b7d2e',
        );
        expect(period.run).not.toHaveBeenCalled();
        expect(period.status).not.toHaveBeenCalled();
    });
});
