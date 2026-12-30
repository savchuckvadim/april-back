import { Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    parsePortalSource,
    type PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalSourceResolver } from '../lib/portal-source.resolver';

const DOMAIN = 'april-dev.bitrix24.ru';
const defaults = getPortalAppDefaults(EnumPortalAppCode.portal);

describe('источник карты портала', () => {
    let resolve: jest.Mock;
    const build = () =>
        new PortalSourceResolver(
            { resolve } as unknown as PortalAppSettingsService,
            new Logger('test'),
        );

    beforeEach(() => {
        resolve = jest.fn().mockResolvedValue(defaults);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => jest.restoreAllMocks());

    it('по умолчанию — Laravel: выкладка ничего не меняет', async () => {
        await expect(build().resolve(DOMAIN)).resolves.toBe('laravel');
        await expect(build().isOwn(DOMAIN)).resolves.toBe(false);
    });

    it('портал переведён — своя сборка, настройка читается раз в минуту', async () => {
        resolve.mockResolvedValue({ ...defaults, portalSource: 'own' });
        const sources = build();

        await expect(sources.isOwn(DOMAIN)).resolves.toBe(true);
        await expect(sources.isOwn(DOMAIN)).resolves.toBe(true);
        expect(resolve).toHaveBeenCalledTimes(1);
    });

    it('настройки не прочитались — прежний источник', async () => {
        resolve.mockRejectedValue(new Error('db down'));

        await expect(build().resolve(DOMAIN)).resolves.toBe('laravel');
    });

    it('без сервиса настроек — прежний источник', async () => {
        const sources = new PortalSourceResolver(undefined, new Logger('test'));

        await expect(sources.resolve(DOMAIN)).resolves.toBe('laravel');
    });

    it.each([undefined, null, '', 'nest', 1])(
        'незнакомое значение %p — прежний источник',
        raw => {
            expect(parsePortalSource(raw)).toBe('laravel');
        },
    );
});
