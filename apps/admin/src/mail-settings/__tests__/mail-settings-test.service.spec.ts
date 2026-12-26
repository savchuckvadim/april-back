import { Logger } from '@nestjs/common';
import {
    MailSender,
    MailSettings,
    MailSettingsService,
    SmtpNetworkProbe,
    SmtpPortProbe,
} from '@lib/mail';
import type { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import { MailSettingsTestService } from '../services/mail-settings-test.service';

const SETTINGS: MailSettings = {
    host: 'smtp.example.ru',
    port: 465,
    secure: true,
    login: 'box@example.ru',
    password: 'secret',
    from: 'box@example.ru',
};

function setup(settings: MailSettings = SETTINGS) {
    const send = jest.fn().mockResolvedValue(undefined);
    const probe = {
        resolve: jest.fn().mockResolvedValue(['192.0.2.1']),
        probePort: jest.fn<Promise<SmtpPortProbe>, [string, number]>(
            (_host, port) =>
                Promise.resolve({
                    port,
                    state: port === 587 ? 'open' : 'timeout',
                    detail: null,
                }),
        ),
    };
    const service = new MailSettingsTestService(
        { refresh: jest.fn() } as unknown as VendorSettingsService,
        {
            current: () => Promise.resolve(settings),
        } as unknown as MailSettingsService,
        { send } as unknown as MailSender,
        probe as unknown as SmtpNetworkProbe,
    );
    return { service, send, probe };
}

describe('MailSettingsTestService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('письмо ушло — без диагностики', async () => {
        const { service, send, probe } = setup();
        const result = await service.test(' me@example.ru ');

        expect(result.ok).toBe(true);
        expect(result.details).toEqual([]);
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ to: 'me@example.ru' }),
        );
        expect(probe.probePort).not.toHaveBeenCalled();
    });

    it('нет соединения — проба DNS и портов и совет сменить порт', async () => {
        const { service, send } = setup();
        send.mockRejectedValue(
            Object.assign(new Error('Connection timeout'), {
                code: 'ETIMEDOUT',
                command: 'CONN',
            }),
        );
        const result = await service.test('me@example.ru');

        expect(result.ok).toBe(false);
        expect(result.message).toContain(
            'не может подключиться к smtp.example.ru:465',
        );
        expect(result.details).toEqual([
            'smtp.example.ru → 192.0.2.1',
            'порт 465: нет ответа (закрыт или режется по пути)',
            'порт 587: открыт',
            expect.stringContaining('поставьте порт 587') as unknown,
        ]);
    });

    it('неверный пароль — причина без сетевой пробы', async () => {
        const { service, send, probe } = setup();
        send.mockRejectedValue(
            Object.assign(new Error('Invalid login: 535'), {
                code: 'EAUTH',
                responseCode: 535,
            }),
        );
        const result = await service.test('me@example.ru');

        expect(result.message).toContain('не принял логин или пароль');
        expect(probe.probePort).not.toHaveBeenCalled();
    });

    it('почта не настроена — письмо не отправляется', async () => {
        const { service, send } = setup({ ...SETTINGS, password: null });
        const result = await service.test('me@example.ru');

        expect(result.message).toContain('Почта не настроена');
        expect(send).not.toHaveBeenCalled();
    });
});
