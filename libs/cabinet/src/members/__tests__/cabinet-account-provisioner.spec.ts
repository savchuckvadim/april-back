import { ConflictException } from '@nestjs/common';
import type { User } from 'generated/prisma';
import type { CabinetUserRepository } from '../../persistence/cabinet-user.repository';
import { CabinetAccountProvisioner } from '../cabinet-account-provisioner';

const EMAIL = 'anna@company.ru';

/** Учётка с этим email; undefined — её нет, null — без организации. */
function setup(clientId?: bigint | null) {
    const user =
        clientId === undefined
            ? null
            : ({ id: 7n, email: EMAIL, client_id: clientId } as User);
    const users = {
        findByEmail: jest.fn().mockResolvedValue(user),
        create: jest.fn(),
        setClient: jest.fn(),
    };
    return {
        users,
        provisioner: new CabinetAccountProvisioner(
            users as unknown as CabinetUserRepository,
        ),
    };
}

describe('CabinetAccountProvisioner', () => {
    describe('assertAvailable — можно ли взять email, без записи', () => {
        it.each([
            ['учётки нет', undefined, 5n],
            ['учётки нет, организации тоже ещё нет', undefined, null],
            ['учётка без организации', null, 5n],
            ['учётка без организации, организации ещё нет', null, null],
            ['учётка этой же организации', 5n, 5n],
        ])('можно: %s', async (_name, accountClient, clientId) => {
            const { users, provisioner } = setup(accountClient);

            await expect(
                provisioner.assertAvailable(EMAIL, clientId),
            ).resolves.toBeUndefined();
            expect(users.create).not.toHaveBeenCalled();
            expect(users.setClient).not.toHaveBeenCalled();
        });

        it.each([
            ['учётка другой организации', 6n, 5n],
            ['организации ещё нет, а у учётки она есть', 6n, null],
        ])('нельзя: %s — 409', async (_name, accountClient, clientId) => {
            const { users, provisioner } = setup(accountClient);

            const attempt = provisioner.assertAvailable(EMAIL, clientId);

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow(
                'уже используется учётной записью другой организации',
            );
            expect(users.create).not.toHaveBeenCalled();
            expect(users.setClient).not.toHaveBeenCalled();
        });
    });
});
