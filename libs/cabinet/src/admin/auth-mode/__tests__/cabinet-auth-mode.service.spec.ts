import { BadRequestException } from '@nestjs/common';
import {
    LOCAL_APP_SCOPES,
    LocalAppConnection,
    LocalAppConnectionService,
} from '@lib/marketplace-core';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PBXService } from '@lib/pbx';
import {
    AuthModePortal,
    CabinetAuthModeService,
} from '../cabinet-auth-mode.service';

type ConnectionMock = jest.Mocked<
    Pick<LocalAppConnectionService, 'status' | 'check'>
>;
type PbxMock = jest.Mocked<Pick<PBXService, 'initApp'>>;
type SettingsMock = jest.Mocked<
    Pick<PortalAppSettingsService, 'resolveWithStored' | 'save'>
>;

const PORTAL: AuthModePortal = {
    portalId: 12,
    domain: 'april-dev.bitrix24.ru',
    memberId: 'member-1',
};

const installed = (yes: boolean) =>
    ({ install: { installed: yes } }) as LocalAppConnection;

describe('CabinetAuthModeService', () => {
    let connection: ConnectionMock;
    let pbx: PbxMock;
    let settings: SettingsMock;
    let call: jest.Mock;
    let service: CabinetAuthModeService;

    const appPortal = (patch: { key?: string; deals?: unknown[] } = {}) => ({
        key: 'rest/1/hook',
        deals: [{ id: 1 }],
        ...patch,
    });

    beforeEach(() => {
        call = jest.fn().mockResolvedValue({ result: [...LOCAL_APP_SCOPES] });
        connection = {
            status: jest.fn().mockResolvedValue(installed(true)),
            check: jest.fn().mockResolvedValue({ result: 'ok', message: 'ok' }),
        };
        pbx = {
            initApp: jest.fn().mockResolvedValue({
                bitrix: { api: { call } },
                portal: appPortal(),
            } as never),
        };
        settings = {
            resolveWithStored: jest.fn().mockResolvedValue({
                values: { bitrixAuthMode: 'webhook' },
                storedKeys: ['bitrixAuthMode'],
            } as never),
            save: jest.fn().mockResolvedValue({} as never),
        };
        service = new CabinetAuthModeService(
            connection as unknown as LocalAppConnectionService,
            pbx as unknown as PBXService,
            settings as unknown as PortalAppSettingsService,
        );
    });

    describe('check', () => {
        it('всё на месте → ready, пробный вызов scope токеном приложения', async () => {
            const result = await service.check(PORTAL);

            expect(result.ready).toBe(true);
            expect(result.steps.map(s => [s.step, s.status])).toEqual([
                ['install', 'ok'],
                ['token', 'ok'],
                ['scopes', 'ok'],
                ['portal_model', 'ok'],
                ['webhook', 'ok'],
            ]);
            expect(pbx.initApp).toHaveBeenCalledWith('april-dev.bitrix24.ru');
            expect(call).toHaveBeenCalledWith('scope', {});
        });

        it('приложение не установлено → fail, дальше не проверяем', async () => {
            connection.status.mockResolvedValue(installed(false));

            const result = await service.check(PORTAL);

            expect(result.ready).toBe(false);
            expect(result.steps).toHaveLength(1);
            expect(connection.check).not.toHaveBeenCalled();
        });

        it('токен не обновился → fail с пояснением проверки ключей', async () => {
            connection.check.mockResolvedValue({
                result: 'keys_invalid',
                message: 'Битрикс24 не принял ключи',
            });

            const result = await service.check(PORTAL);

            expect(result.ready).toBe(false);
            expect(result.steps[1]).toMatchObject({
                step: 'token',
                status: 'fail',
                message: 'Битрикс24 не принял ключи',
            });
            expect(pbx.initApp).not.toHaveBeenCalled();
        });

        it('не хватает прав → fail со списком недостающих', async () => {
            call.mockResolvedValue({ result: ['crm', 'user'] });

            const result = await service.check(PORTAL);

            const scopes = result.steps.find(s => s.step === 'scopes');
            expect(result.ready).toBe(false);
            expect(scopes?.status).toBe('fail');
            expect(scopes?.message).toContain(
                'Встраивание приложений (placement)',
            );
            expect(scopes?.message).not.toContain('(crm)');
        });

        it('пробный вызов упал → fail на шаге прав', async () => {
            pbx.initApp.mockRejectedValue(new Error('NO_INSTALL'));

            const result = await service.check(PORTAL);

            expect(result.ready).toBe(false);
            expect(result.steps.at(-1)).toMatchObject({
                step: 'scopes',
                status: 'fail',
            });
        });

        it('нет вебхука и стадий → предупреждения, но переводить можно', async () => {
            pbx.initApp.mockResolvedValue({
                bitrix: { api: { call } },
                portal: appPortal({ key: '', deals: [] }),
            } as never);

            const result = await service.check(PORTAL);

            expect(result.ready).toBe(true);
            expect(
                result.steps.filter(s => s.status === 'warn').map(s => s.step),
            ).toEqual(['portal_model', 'webhook']);
        });
    });

    describe('switch', () => {
        it('на OAuth после успешной проверки — сохраняет app', async () => {
            await service.switch(PORTAL, 'app');

            expect(settings.save).toHaveBeenCalledWith(
                12,
                EnumPortalAppCode.portal,
                { bitrixAuthMode: 'app' },
            );
        });

        it('на OAuth без готовности — 400 и режим не меняется', async () => {
            connection.status.mockResolvedValue(installed(false));

            await expect(service.switch(PORTAL, 'app')).rejects.toBeInstanceOf(
                BadRequestException,
            );
            expect(settings.save).not.toHaveBeenCalled();
        });

        it('возврат на вебхук — без проверки', async () => {
            await service.switch(PORTAL, 'webhook');

            expect(connection.status).not.toHaveBeenCalled();
            expect(settings.save).toHaveBeenCalledWith(
                12,
                EnumPortalAppCode.portal,
                { bitrixAuthMode: 'webhook' },
            );
        });
    });

    it('state: режим из настроек и признак явного выбора', async () => {
        await expect(service.state(PORTAL)).resolves.toEqual({
            mode: 'webhook',
            stored: true,
        });
    });
});
