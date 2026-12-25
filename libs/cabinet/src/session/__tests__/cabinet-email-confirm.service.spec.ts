import type { User } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { CabinetConfig } from '../../config/cabinet.config';
import type { CabinetMailer } from '../../infrastructure/cabinet-mailer.port';
import type { CabinetThrottle } from '../../infrastructure/cabinet-throttle';
import type {
    ActiveCabinetToken,
    CabinetTokenRepository,
} from '../../persistence/cabinet-token.repository';
import type { CabinetUserRepository } from '../../persistence/cabinet-user.repository';
import { CabinetEmailConfirmService } from '../cabinet-email-confirm.service';

const TOKEN_NAME = 'cabinet_email_confirm';

/** Токены в памяти: сохранить, найти, погасить один или все. */
function memoryTokens() {
    const store = new Map<string, ActiveCabinetToken>();
    return {
        store,
        repository: {
            save: jest.fn(
                (
                    userId: bigint,
                    _name: string,
                    token: string,
                    _expiresAt: Date,
                    abilities: string | null,
                ) => {
                    store.set(token, { userId, abilities });
                    return Promise.resolve();
                },
            ),
            findActive: jest.fn((token: string) =>
                Promise.resolve(store.get(token) ?? null),
            ),
            consume: jest.fn((token: string) => {
                const row = store.get(token);
                store.delete(token);
                return Promise.resolve(row?.userId ?? null);
            }),
            revokeAll: jest.fn(() => {
                store.clear();
                return Promise.resolve();
            }),
        },
    };
}

describe('CabinetEmailConfirmService (почта без пароля)', () => {
    let user: User;
    let tokens: ReturnType<typeof memoryTokens>;
    let confirmEmail: jest.Mock;
    let sendEmailConfirm: jest.Mock;
    let hit: jest.Mock;
    let service: CabinetEmailConfirmService;

    beforeEach(() => {
        user = {
            id: 17n,
            email: 'ivan@company.ru',
            name: 'Иван',
            email_verified_at: null,
        } as User;
        tokens = memoryTokens();
        confirmEmail = jest.fn((_id: bigint, email: string) =>
            Promise.resolve(email === user.email),
        );
        sendEmailConfirm = jest.fn().mockResolvedValue(false);
        hit = jest.fn().mockResolvedValue(undefined);
        service = new CabinetEmailConfirmService(
            { siteUrl: () => 'https://site.test' } as unknown as CabinetConfig,
            tokens.repository as unknown as CabinetTokenRepository,
            {
                findById: jest.fn(() => Promise.resolve(user)),
                confirmEmail,
            } as unknown as CabinetUserRepository,
            { sendEmailConfirm } as unknown as CabinetMailer,
            { hit } as unknown as CabinetThrottle,
        );
    });

    const issueToken = async (): Promise<string> => {
        const { url } = await service.issueLink(user);
        return url.split('/').pop() ?? '';
    };

    it('ссылка на 7 дней, есть в ответе и без письма; прежние гаснут', async () => {
        const link = await service.issueLink(user);
        expect(link.url).toMatch(
            /^https:\/\/site\.test\/auth\/confirm-email\/[0-9a-f]{96}$/,
        );
        expect(link.emailSent).toBe(false);
        const days = (link.expiresAt.getTime() - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(6.9);
        expect(days).toBeLessThanOrEqual(7);
        expect(tokens.repository.revokeAll).toHaveBeenCalledWith(
            17n,
            TOKEN_NAME,
        );
        expect(sendEmailConfirm).toHaveBeenCalledWith(
            expect.objectContaining({ to: 'ivan@company.ru', url: link.url }),
        );
        // Адрес в отметке токена — только хэшем.
        const [stored] = [...tokens.store.values()];
        expect(stored.abilities).toContain('email:');
        expect(stored.abilities).not.toContain('ivan');
    });

    it('открытие страницы показывает маску и ничего не подтверждает', async () => {
        const token = await issueToken();
        await expect(service.inspect(token)).resolves.toEqual({
            valid: true,
            emailMasked: 'i***@company.ru',
        });
        expect(confirmEmail).not.toHaveBeenCalled();
        expect(tokens.repository.consume).not.toHaveBeenCalled();
        expect(tokens.store.size).toBe(1);
    });

    it('кнопка подтверждает один раз', async () => {
        const token = await issueToken();
        await service.confirm(token);
        expect(confirmEmail).toHaveBeenCalledWith(17n, 'ivan@company.ru');

        await expect(service.confirm(token)).rejects.toBeInstanceOf(
            UserInputException,
        );
        expect(confirmEmail).toHaveBeenCalledTimes(1);
        await expect(service.inspect(token)).resolves.toEqual({
            valid: false,
            emailMasked: null,
        });
    });

    it('новая ссылка гасит прежнюю', async () => {
        const first = await issueToken();
        const second = await issueToken();
        await expect(service.confirm(first)).rejects.toThrow('недействительна');
        await expect(service.confirm(second)).resolves.toBeUndefined();
    });

    it('сменили почту — прежняя ссылка не действует', async () => {
        const token = await issueToken();
        user = { ...user, email: 'petr@company.ru' };
        await expect(service.inspect(token)).resolves.toEqual({
            valid: false,
            emailMasked: null,
        });
        await expect(service.confirm(token)).rejects.toThrow('недействительна');
        expect(confirmEmail).not.toHaveBeenCalled();
    });

    it('незнакомая ссылка — отказ', async () => {
        await expect(service.confirm('нет такой')).rejects.toBeInstanceOf(
            UserInputException,
        );
        await expect(service.inspect('нет такой')).resolves.toMatchObject({
            valid: false,
        });
    });

    it('частота ограничена и при проверке, и при подтверждении', async () => {
        const token = await issueToken();
        await service.inspect(token);
        await service.confirm(token);
        expect(hit).toHaveBeenCalledTimes(2);
        // В ключе счётчика самого токена нет.
        expect(JSON.stringify(hit.mock.calls)).not.toContain(token);
    });

    it('у учётки нет email — подтверждать нечего', async () => {
        await expect(
            service.issueLink({ ...user, email: null }),
        ).rejects.toBeInstanceOf(UserInputException);
        expect(tokens.repository.save).not.toHaveBeenCalled();
    });
});
