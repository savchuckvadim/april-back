import { Logger } from '@nestjs/common';
import type { MailSender } from '@lib/mail';
import { CabinetPasswordLinkTemplate } from '@lib/mail/templates/cabinet-password-link.template';
import { CabinetMailerService } from '../cabinet-mailer.service';

jest.mock('@react-email/components', () => ({
    render: jest.fn().mockResolvedValue('<p>письмо</p>'),
}));
jest.mock('@lib/mail/templates/cabinet-email-confirm.template', () => ({
    CabinetEmailConfirmTemplate: jest.fn(),
}));
jest.mock('@lib/mail/templates/cabinet-password-link.template', () => ({
    CabinetPasswordLinkTemplate: jest.fn(),
}));

const MAIL = {
    to: 'me@example.ru',
    name: 'Анна',
    url: 'https://site.example.ru/x',
    purpose: 'setup' as const,
    expiresAt: new Date('2026-12-26T12:00:00Z'),
    portals: ['company.bitrix24.ru'],
    loginUrl: 'https://site.example.ru/auth/login',
};

function setup() {
    const send = jest.fn().mockResolvedValue(undefined);
    const service = new CabinetMailerService({
        send,
    } as unknown as MailSender);
    return { service, send };
}

describe('CabinetMailerService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('письмо ушло — true', async () => {
        const { service, send } = setup();
        await expect(service.sendPasswordLink(MAIL)).resolves.toBe(true);
        expect(send).toHaveBeenCalledWith({
            to: 'me@example.ru',
            subject: 'Доступ в кабинет April',
            html: '<p>письмо</p>',
        });
    });

    it('в письме — логин, порталы и страница входа', async () => {
        const { service } = setup();
        await service.sendPasswordLink(MAIL);
        expect(CabinetPasswordLinkTemplate).toHaveBeenCalledWith(
            expect.objectContaining({
                login: 'me@example.ru',
                portals: ['company.bitrix24.ru'],
                loginUrl: 'https://site.example.ru/auth/login',
            }),
        );
    });

    it('сбой отправки — false, без исключения', async () => {
        const { service, send } = setup();
        send.mockRejectedValue(new Error('Connection timeout'));
        await expect(service.sendPasswordLink(MAIL)).resolves.toBe(false);
        await expect(service.sendEmailConfirm(MAIL)).resolves.toBe(false);
    });
});
