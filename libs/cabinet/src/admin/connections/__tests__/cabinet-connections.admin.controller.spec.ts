import 'reflect-metadata';
import {
    HTTP_CODE_METADATA,
    MODULE_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import {
    CabinetAdminModule,
    CabinetApiModule,
    CabinetTelegramWebhookModule,
} from '../../../cabinet-api.module';
import type { CabinetConnectionBoardService } from '../cabinet-connection-board.service';
import type { CabinetConnectionStartService } from '../cabinet-connection-start.service';
import { CabinetConnectionsAdminController } from '../cabinet-connections.admin.controller';
import { DOMAIN, ownerOf } from './connection-rows.fixture';

const ADMIN = { sub: 'admin', login: 'admin', role: Role.SUPER_USER };

const metadataOf = (key: string, target: object): unknown =>
    Reflect.getMetadata(key, target) as unknown;

const handlerOf = (name: 'start' | 'board'): object =>
    Object.getOwnPropertyDescriptor(
        CabinetConnectionsAdminController.prototype,
        name,
    )?.value as object;

describe('CabinetConnectionsAdminController', () => {
    const start = jest.fn().mockResolvedValue({ portalId: 12, owner: null });
    const controller = new CabinetConnectionsAdminController(
        { start } as unknown as CabinetConnectionStartService,
        {} as unknown as CabinetConnectionBoardService,
    );

    it('только для SUPER_USER и только в админке', () => {
        expect(
            metadataOf(ROLES_KEY, CabinetConnectionsAdminController),
        ).toEqual([Role.SUPER_USER]);
        // Ни одна ручка не переопределяет роль класса.
        for (const name of ['start', 'board'] as const) {
            expect(metadataOf(ROLES_KEY, handlerOf(name))).toBeUndefined();
        }

        const controllersOf = (module: object) =>
            metadataOf(MODULE_METADATA.CONTROLLERS, module);
        expect(controllersOf(CabinetAdminModule)).toContain(
            CabinetConnectionsAdminController,
        );
        for (const module of [CabinetApiModule, CabinetTelegramWebhookModule]) {
            expect(controllersOf(module)).not.toContain(
                CabinetConnectionsAdminController,
            );
        }
    });

    it('POST connections отвечает 200', () => {
        expect(metadataOf(PATH_METADATA, handlerOf('start'))).toBe(
            'connections',
        );
        expect(metadataOf(HTTP_CODE_METADATA, handlerOf('start'))).toBe(200);
    });

    it('чего не прислали — null, подключает — вошедший администратор', async () => {
        await expect(
            controller.start(ADMIN, { domain: DOMAIN, clientId: 6 }),
        ).resolves.toEqual({ portalId: 12, owner: null });
        expect(start).toHaveBeenLastCalledWith(
            {
                domain: DOMAIN,
                clientId: 6,
                clientName: null,
                clientEmail: null,
                owner: null,
            },
            ADMIN,
        );
    });

    it('владелец доходит до сервиса как прислали', async () => {
        const owner = ownerOf({ bitrixUserId: '7' });

        await controller.start(ADMIN, {
            domain: DOMAIN,
            clientName: 'ООО Ромашка',
            clientEmail: 'r@r.ru',
            owner,
        });

        expect(start).toHaveBeenLastCalledWith(
            {
                domain: DOMAIN,
                clientId: null,
                clientName: 'ООО Ромашка',
                clientEmail: 'r@r.ru',
                owner,
            },
            ADMIN,
        );
    });
});
