import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { Role } from '@lib/auth';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { CallCatchUpAdminModule } from '../call-catch-up-admin.module';
import {
    CALL_CATCH_UP_ADMIN_PATH,
    CallCatchUpController,
} from '../controllers/call-catch-up.controller';
import {
    CALL_RETRANSCRIBE_ADMIN_PATH,
    CallRetranscribeController,
} from '../controllers/call-retranscribe.controller';

/**
 * Админские ручки догона звонков и повторного распознавания: пути, права
 * (только суперпользователь), живут только в админке и поднимаются в DI.
 */
const handlerOf = (controller: { prototype: object }, name: string) =>
    (controller.prototype as Record<string, object>)[name];

describe('ручки догона звонков и повторного распознавания', () => {
    it('пути: admin/call-report/catch-up и admin/call-report/retranscribe', () => {
        expect(CALL_CATCH_UP_ADMIN_PATH).toBe('admin/call-report/catch-up');
        expect(CALL_RETRANSCRIBE_ADMIN_PATH).toBe(
            'admin/call-report/retranscribe',
        );
        expect(Reflect.getMetadata(PATH_METADATA, CallCatchUpController)).toBe(
            'admin/call-report/catch-up',
        );
        expect(
            Reflect.getMetadata(PATH_METADATA, CallRetranscribeController),
        ).toBe('admin/call-report/retranscribe');
    });

    it.each([
        ['догон', CallCatchUpController],
        ['повторное распознавание', CallRetranscribeController],
    ])('%s: оба метода — POST запуска и GET состояния', (_name, controller) => {
        expect(
            Reflect.getMetadata(
                METHOD_METADATA,
                handlerOf(controller, 'start'),
            ),
        ).toBe(RequestMethod.POST);
        expect(
            Reflect.getMetadata(
                METHOD_METADATA,
                handlerOf(controller, 'status'),
            ),
        ).toBe(RequestMethod.GET);
    });

    it.each([
        ['догон', CallCatchUpController],
        ['повторное распознавание', CallRetranscribeController],
    ])(
        '%s: только суперпользователь — не суперпользователю отказ',
        (_name, controller) => {
            expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual([
                Role.SUPER_USER,
            ]);
            // Ни один метод не ослабляет право — собственных ролей у методов нет.
            for (const name of ['start', 'status']) {
                expect(
                    Reflect.getMetadata(ROLES_KEY, handlerOf(controller, name)),
                ).toBeUndefined();
            }
        },
    );

    it('повторное распознавание: флаг textOnly из тела уходит в сервис', async () => {
        const service = { start: jest.fn().mockResolvedValue({}) };
        const controller = new CallRetranscribeController(service as never);
        await controller.start(
            {
                domain: 'gsr.bitrix24.ru',
                transcriptionIds: ['4461'],
                textOnly: true,
            },
            undefined,
        );
        expect(service.start).toHaveBeenCalledWith({
            domain: 'gsr.bitrix24.ru',
            transcriptionIds: ['4461'],
            requestedBy: undefined,
            textOnly: true,
        });
    });

    it('модуль только в админке; DI-граф цел (очередь, Redis, хранилище расшифровок)', () => {
        expect(
            findMissingDependenciesDeep(CallCatchUpAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
