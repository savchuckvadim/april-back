import { createTransport } from 'nodemailer';
import { MailNotConfiguredError, MailSender } from '../mail-sender';
import { MailSettings, MailSettingsService } from '../mail-settings.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const SETTINGS: MailSettings = {
    host: 'smtp.example.ru',
    port: 465,
    secure: true,
    login: 'box@example.ru',
    password: 'password',
    from: 'box@example.ru',
};

const LETTER = { to: 'me@example.ru', subject: 'Тема', html: '<p>x</p>' };

const createMock = createTransport as unknown as jest.Mock<
    unknown,
    [Record<string, unknown>]
>;

const fakeTransport = () => ({
    sendMail: jest.fn().mockResolvedValue({}),
    close: jest.fn(),
});

function setup() {
    let settings = SETTINGS;
    const transports: ReturnType<typeof fakeTransport>[] = [];
    createMock.mockReset().mockImplementation(() => {
        const transport = fakeTransport();
        transports.push(transport);
        return transport;
    });
    const sender = new MailSender({
        current: () => Promise.resolve(settings),
    } as unknown as MailSettingsService);
    const change = (patch: Partial<MailSettings>) => {
        settings = { ...settings, ...patch };
    };
    return { sender, transports, change };
}

describe('MailSender', () => {
    it('465 — шифрование сразу, сертификат проверяется', async () => {
        const { sender, transports } = setup();
        await sender.send(LETTER);

        expect(createMock).toHaveBeenCalledWith(
            expect.objectContaining({ secure: true, requireTLS: false }),
        );
        expect(createMock.mock.calls[0][0]).not.toHaveProperty('tls');
        expect(transports[0].sendMail).toHaveBeenCalledWith({
            from: '"April" <box@example.ru>',
            ...LETTER,
        });
    });

    it('другой порт — обязательный STARTTLS', async () => {
        const { sender, change } = setup();
        change({ port: 587, secure: false });
        await sender.send(LETTER);
        expect(createMock).toHaveBeenCalledWith(
            expect.objectContaining({ secure: false, requireTLS: true }),
        );
    });

    it('те же настройки — тот же транспорт, смена — новый, старый закрыт', async () => {
        const { sender, transports, change } = setup();
        await sender.send(LETTER);
        await sender.send(LETTER);
        expect(transports).toHaveLength(1);

        change({ password: 'other' });
        await sender.send(LETTER);
        expect(transports).toHaveLength(2);
        expect(transports[0].close).toHaveBeenCalledTimes(1);
        expect(transports[1].close).not.toHaveBeenCalled();
    });

    it('старый транспорт не закрывается, пока через него уходит письмо', async () => {
        const { sender, transports, change } = setup();
        await sender.send(LETTER);
        let finish: () => void = () => undefined;
        transports[0].sendMail.mockReturnValueOnce(
            new Promise<void>(resolve => (finish = () => resolve())),
        );
        const pending = sender.send(LETTER);

        change({ host: 'smtp.other.ru' });
        await sender.send(LETTER);
        expect(transports[0].close).not.toHaveBeenCalled();

        finish();
        await pending;
        expect(transports[0].close).toHaveBeenCalledTimes(1);
    });

    it('неполные настройки — понятная ошибка без транспорта', async () => {
        const { sender, change } = setup();
        change({ password: null });
        await expect(sender.send(LETTER)).rejects.toBeInstanceOf(
            MailNotConfiguredError,
        );
        expect(createMock).not.toHaveBeenCalled();
    });
});
