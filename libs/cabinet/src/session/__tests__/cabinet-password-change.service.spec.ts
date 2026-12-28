import { HttpException, NotFoundException } from '@nestjs/common';
import { User } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CabinetThrottle } from '../../infrastructure/cabinet-throttle';
import { PasswordHasher } from '../../infrastructure/password-hasher';
import { CabinetTokenRepository } from '../../persistence/cabinet-token.repository';
import { CabinetUserRepository } from '../../persistence/cabinet-user.repository';
import { CabinetPasswordChangeService } from '../cabinet-password-change.service';

const ID = BigInt(17);
const CURRENT = 'Пароль2026';
const NEXT = 'НовыйПароль2027';

describe('CabinetPasswordChangeService (смена пароля из кабинета)', () => {
    let user: User;
    let users: jest.Mocked<
        Pick<CabinetUserRepository, 'findById' | 'replacePasswordHash'>
    >;
    let tokens: jest.Mocked<Pick<CabinetTokenRepository, 'revokeAll'>>;
    let hasher: jest.Mocked<Pick<PasswordHasher, 'hash' | 'verify'>>;
    let throttle: jest.Mocked<Pick<CabinetThrottle, 'hit' | 'reset'>>;
    let service: CabinetPasswordChangeService;

    beforeEach(() => {
        user = { id: ID, password: 'hash:old' } as User;
        users = {
            findById: jest.fn().mockResolvedValue(user),
            replacePasswordHash: jest
                .fn()
                .mockImplementation((id: bigint, password: string) =>
                    Promise.resolve({ ...user, id, password }),
                ),
        };
        tokens = { revokeAll: jest.fn().mockResolvedValue(undefined) };
        hasher = {
            hash: jest.fn().mockResolvedValue('hash:new'),
            verify: jest
                .fn()
                .mockImplementation((password: string) =>
                    Promise.resolve(password === CURRENT),
                ),
        };
        throttle = {
            hit: jest.fn().mockResolvedValue(undefined),
            reset: jest.fn().mockResolvedValue(undefined),
        };
        service = new CabinetPasswordChangeService(
            users as unknown as CabinetUserRepository,
            tokens as unknown as CabinetTokenRepository,
            hasher as unknown as PasswordHasher,
            throttle as unknown as CabinetThrottle,
        );
    });

    it('верный текущий: новый хэш, все входы и ссылки гаснут, счётчик обнулён', async () => {
        const updated = await service.change(ID, CURRENT, NEXT);

        expect(updated.password).toBe('hash:new');
        expect(users.replacePasswordHash).toHaveBeenCalledWith(ID, 'hash:new');
        expect(tokens.revokeAll.mock.calls).toEqual([
            [ID, 'cabinet_refresh'],
            [ID, 'cabinet_password_reset'],
            [ID, 'cabinet_password_setup'],
        ]);
        expect(throttle.reset).toHaveBeenCalledWith('password-change:17');
    });

    it('неверный текущий — 400, а не 401: сессия цела, ничего не меняется', async () => {
        const attempt = service.change(ID, 'мимо', NEXT);
        await expect(attempt).rejects.toBeInstanceOf(UserInputException);
        await expect(attempt).rejects.toThrow('Текущий пароль неверный');

        expect(users.replacePasswordHash).not.toHaveBeenCalled();
        expect(tokens.revokeAll).not.toHaveBeenCalled();
        expect(throttle.reset).not.toHaveBeenCalled();
    });

    it.each([
        ['тот же пароль', CURRENT, 'Новый пароль совпадает с текущим'],
        ['слабый пароль', 'безцифрвообще', 'хотя бы одну цифру'],
    ])('%s — отказ без записи', async (_name, next, message) => {
        await expect(service.change(ID, CURRENT, next)).rejects.toThrow(
            message,
        );
        expect(users.replacePasswordHash).not.toHaveBeenCalled();
        expect(tokens.revokeAll).not.toHaveBeenCalled();
    });

    it('слишком много попыток — пароль даже не сверяется', async () => {
        throttle.hit.mockRejectedValue(new HttpException('пауза', 429));
        await expect(service.change(ID, CURRENT, NEXT)).rejects.toThrow(
            'пауза',
        );
        expect(hasher.verify).not.toHaveBeenCalled();
    });

    it('учётки уже нет — 404', async () => {
        users.findById.mockResolvedValue(null);
        await expect(service.change(ID, CURRENT, NEXT)).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});
