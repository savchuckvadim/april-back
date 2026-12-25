import { PrismaService } from '@lib/core/prisma/prisma.service';
import {
    CabinetTokenRepository,
    hashOpaqueToken,
} from '../cabinet-token.repository';

const NAME = 'cabinet_email_confirm';
const FUTURE = new Date(Date.now() + 86_400_000);
const PAST = new Date(Date.now() - 1000);

describe('CabinetTokenRepository', () => {
    let create: jest.Mock;
    let findFirst: jest.Mock;
    let deleteMany: jest.Mock;
    let repository: CabinetTokenRepository;

    beforeEach(() => {
        create = jest.fn().mockResolvedValue({});
        findFirst = jest.fn().mockResolvedValue(null);
        deleteMany = jest.fn().mockResolvedValue({ count: 1 });
        repository = new CabinetTokenRepository({
            personal_access_tokens: { create, findFirst, deleteMany },
        } as unknown as PrismaService);
    });

    it('хранит только хэш токена; отметка — по желанию', async () => {
        await repository.save(17n, NAME, 'token-1', FUTURE, '["email:x"]');
        await repository.save(17n, NAME, 'token-2', FUTURE);
        const saved = create.mock.calls as [
            { data: Record<string, unknown> },
        ][];
        expect(saved[0][0].data).toMatchObject({
            name: NAME,
            token: hashOpaqueToken('token-1'),
            abilities: '["email:x"]',
        });
        expect(saved[1][0].data.abilities).toBeNull();
    });

    it('действующий токен отдаёт владельца и отметку', async () => {
        findFirst.mockResolvedValue({
            id: 1n,
            tokenable_id: 17n,
            abilities: '["email:x"]',
            expires_at: FUTURE,
        });
        await expect(repository.findActive('token', NAME)).resolves.toEqual({
            userId: 17n,
            abilities: '["email:x"]',
        });
        await expect(repository.findUserId('token', NAME)).resolves.toBe(17n);
        expect(deleteMany).not.toHaveBeenCalled();
    });

    it('истёкший удаляется и не действует', async () => {
        findFirst.mockResolvedValue({
            id: 1n,
            tokenable_id: 17n,
            abilities: null,
            expires_at: PAST,
        });
        await expect(repository.consume('token', NAME)).resolves.toBeNull();
        expect(deleteMany).toHaveBeenCalledWith({ where: { id: 1n } });
    });
});
