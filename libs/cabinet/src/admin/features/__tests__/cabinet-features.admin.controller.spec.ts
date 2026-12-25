import 'reflect-metadata';
import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import type { CabinetAccessService } from '../../../access/cabinet-access.service';
import {
    CabinetAdminModule,
    CabinetApiModule,
    CabinetTelegramWebhookModule,
} from '../../../cabinet-api.module';
import { PLATFORM, PORTAL } from '../../people/__tests__/people.fixture';
import { CabinetFeaturesAdminController } from '../cabinet-features.admin.controller';
import type { CabinetFeaturesService } from '../cabinet-features.service';

const ADMIN = { sub: 'admin', login: 'admin', role: Role.SUPER_USER };

const metadataOf = (key: string, target: object): unknown =>
    Reflect.getMetadata(key, target) as unknown;

describe('CabinetFeaturesAdminController', () => {
    it('только для SUPER_USER, адрес — под порталом', () => {
        expect(metadataOf(ROLES_KEY, CabinetFeaturesAdminController)).toEqual([
            Role.SUPER_USER,
        ]);
        expect(metadataOf(PATH_METADATA, CabinetFeaturesAdminController)).toBe(
            'admin/cabinet/portals/:portalId/features',
        );
        // Ручка не переопределяет роль класса.
        const handler = Object.getOwnPropertyDescriptor(
            CabinetFeaturesAdminController.prototype,
            'features',
        )?.value as object;
        expect(metadataOf(ROLES_KEY, handler)).toBeUndefined();
    });

    it('подключён только к админке', () => {
        const controllersOf = (module: object) =>
            metadataOf(MODULE_METADATA.CONTROLLERS, module);
        expect(controllersOf(CabinetAdminModule)).toContain(
            CabinetFeaturesAdminController,
        );
        for (const module of [CabinetApiModule, CabinetTelegramWebhookModule]) {
            expect(controllersOf(module)).not.toContain(
                CabinetFeaturesAdminController,
            );
        }
    });

    it('читает портал из адреса', async () => {
        const resolve = jest.fn().mockResolvedValue(PLATFORM);
        const answer = { parts: [], features: [] };
        const read = jest.fn().mockResolvedValue(answer);
        const controller = new CabinetFeaturesAdminController(
            { resolve } as unknown as CabinetAccessService,
            { read } as unknown as CabinetFeaturesService,
        );

        await expect(controller.features(ADMIN, 12)).resolves.toBe(answer);
        expect(resolve).toHaveBeenCalledWith(ADMIN, 12n);
        expect(read).toHaveBeenCalledWith(PORTAL);
    });
});
