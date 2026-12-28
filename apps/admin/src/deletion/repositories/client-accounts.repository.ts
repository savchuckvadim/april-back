import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/core/prisma';
import { ClientAccount } from '../deletion.types';

const ACTIVE = { where: { revokedAt: null }, select: { id: true }, take: 1 };

/** Учётки организации и пользуются ли ими. Только чтение. */
@Injectable()
export class ClientAccountsRepository {
    constructor(private readonly prisma: PrismaService) {}

    async listByClient(clientId: number): Promise<ClientAccount[]> {
        const users = await this.prisma.user.findMany({
            where: { client_id: BigInt(clientId) },
            orderBy: { id: 'asc' },
            select: {
                id: true,
                name: true,
                surname: true,
                email: true,
                // Доступ бывает и к порталу другой организации; заявка — тоже.
                portalUsers: ACTIVE,
                telegramBindings: ACTIVE,
            },
        });
        return users.map(({ portalUsers, telegramBindings, ...user }) => ({
            ...user,
            inUse: portalUsers.length > 0 || telegramBindings.length > 0,
        }));
    }
}
