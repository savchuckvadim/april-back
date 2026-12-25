import { ConfigService } from '@nestjs/config';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import {
    CabinetAdminModule,
    CabinetApiModule,
    CabinetTelegramWebhookModule,
} from '../cabinet-api.module';
import { CabinetFeaturesAdminController } from '../admin/features/cabinet-features.admin.controller';
import { CabinetFeaturesService } from '../admin/features/cabinet-features.service';
import { CabinetPeopleAddService } from '../admin/people/cabinet-people-add.service';
import { CabinetPeopleLinksService } from '../admin/people/cabinet-people-links.service';
import { CabinetPeopleListsService } from '../admin/people/cabinet-people-lists.service';
import { CabinetPeopleReadService } from '../admin/people/cabinet-people-read.service';
import { CabinetPeopleUpdateService } from '../admin/people/cabinet-people-update.service';
import { CabinetEmailConfirmController } from '../controllers/cabinet-email-confirm.controller';

/**
 * Модули кабинета собираются целиком в любом приложении-потребителе
 * (cabinet, pbx, admin, bot): почта и настройки вендора — необязательные
 * (@Optional), всё остальное модуль приносит сам.
 */
describe('DI-граф модулей кабинета клиента', () => {
    it.each([
        ['CabinetApiModule (cabinet, pbx)', CabinetApiModule],
        ['CabinetAdminModule (admin)', CabinetAdminModule],
        ['CabinetTelegramWebhookModule (bot)', CabinetTelegramWebhookModule],
    ])('%s: все зависимости доступны', (_name, module) => {
        expect(findMissingDependenciesDeep(module, [ConfigService])).toEqual(
            [],
        );
    });

    const declared = (key: string, module: object): unknown =>
        Reflect.getMetadata(key, module) as unknown;

    it('сервисы вкладки «Сотрудники» — только в админке', () => {
        for (const service of [
            CabinetPeopleReadService,
            CabinetPeopleListsService,
            CabinetPeopleAddService,
            CabinetPeopleUpdateService,
            CabinetPeopleLinksService,
        ]) {
            expect(
                declared(MODULE_METADATA.PROVIDERS, CabinetAdminModule),
            ).toContain(service);
            expect(
                declared(MODULE_METADATA.PROVIDERS, CabinetApiModule),
            ).not.toContain(service);
        }
    });

    it('вкладка «Возможности» — только в админке', () => {
        expect(
            declared(MODULE_METADATA.CONTROLLERS, CabinetAdminModule),
        ).toContain(CabinetFeaturesAdminController);
        expect(
            declared(MODULE_METADATA.PROVIDERS, CabinetAdminModule),
        ).toContain(CabinetFeaturesService);
        for (const module of [CabinetApiModule, CabinetTelegramWebhookModule]) {
            expect(declared(MODULE_METADATA.CONTROLLERS, module)).not.toContain(
                CabinetFeaturesAdminController,
            );
            expect(declared(MODULE_METADATA.PROVIDERS, module)).not.toContain(
                CabinetFeaturesService,
            );
        }
    });

    it('подтверждение почты по ссылке — рядом с ручками входа', () => {
        expect(
            declared(MODULE_METADATA.CONTROLLERS, CabinetApiModule),
        ).toContain(CabinetEmailConfirmController);
        expect(
            declared(MODULE_METADATA.CONTROLLERS, CabinetAdminModule),
        ).not.toContain(CabinetEmailConfirmController);
    });
});
