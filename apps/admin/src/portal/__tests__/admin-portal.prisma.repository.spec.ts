import { AdminPortalPrismaRepository } from '../repositories/portal.prisma.repository';
import {
    ADMIN_PORTAL_ROW_SELECT,
    AdminPortalRow,
} from '../type/admin-portal.type';
import {
    FRONT_PORTAL_FIELDS,
    HEAVY_PORTAL_TABLES,
    portalRow,
} from './admin-portal.fixture';

type FindUniqueArgs = {
    where: { id: bigint };
    select?: Record<string, boolean>;
    include?: Record<string, boolean>;
};

/**
 * Prisma-заглушка: есть только таблица portal, а Proxy записывает каждую
 * таблицу, к которой обратился репозиторий.
 */
function setup(found: Partial<AdminPortalRow> | null) {
    const findUnique = jest.fn<
        Promise<Partial<AdminPortalRow> | null>,
        [FindUniqueArgs]
    >(() => Promise.resolve(found));
    const touched: string[] = [];
    const prisma = new Proxy<Record<string, unknown>>(
        { portal: { findUnique } },
        {
            get(target, prop): unknown {
                if (typeof prop !== 'string') return undefined;
                touched.push(prop);
                return target[prop];
            },
        },
    );
    const repository = new AdminPortalPrismaRepository(prisma as never);
    return { repository, findUnique, touched };
}

describe('AdminPortalPrismaRepository', () => {
    describe('findById', () => {
        it('читает одну строку portals и ни одной связанной таблицы', async () => {
            const row = portalRow();
            const { repository, findUnique, touched } = setup(row);

            const result = await repository.findById(7);

            expect(result).toBe(row);
            expect(new Set(touched)).toEqual(new Set(['portal']));
            for (const table of HEAVY_PORTAL_TABLES) {
                expect(touched).not.toContain(table);
            }
            expect(findUnique).toHaveBeenCalledTimes(1);
            expect(findUnique).toHaveBeenCalledWith({
                where: { id: 7n },
                select: ADMIN_PORTAL_ROW_SELECT,
            });
        });

        it('не подгружает связи через include', async () => {
            const { repository, findUnique } = setup(portalRow());

            await repository.findById(7);

            const [args] = findUnique.mock.calls[0];
            expect(args.include).toBeUndefined();
        });

        it('нет портала — null', async () => {
            const { repository } = setup(null);

            await expect(repository.findById(404)).resolves.toBeNull();
        });
    });

    describe('ADMIN_PORTAL_ROW_SELECT', () => {
        it('выбирает ровно поля ответа карточки', () => {
            expect(Object.keys(ADMIN_PORTAL_ROW_SELECT).sort()).toEqual(
                [...FRONT_PORTAL_FIELDS].sort(),
            );
        });

        it('не содержит связей портала и ключей интеграций', () => {
            const keys = Object.keys(ADMIN_PORTAL_ROW_SELECT);
            const forbidden: readonly string[] = [
                ...HEAVY_PORTAL_TABLES,
                'clients',
                'templates',
                'bxRqs',
                'nestKey',
                'llmKey',
                'onecKey',
                'vibeKey',
            ];
            expect(keys.filter(key => forbidden.includes(key))).toEqual([]);
        });
    });

    describe('exists', () => {
        it('читает только id портала', async () => {
            const { repository, findUnique, touched } = setup({ id: 7n });

            await expect(repository.exists(7)).resolves.toBe(true);

            expect(new Set(touched)).toEqual(new Set(['portal']));
            expect(findUnique).toHaveBeenCalledWith({
                where: { id: 7n },
                select: { id: true },
            });
        });

        it('нет портала — false', async () => {
            const { repository } = setup(null);

            await expect(repository.exists(404)).resolves.toBe(false);
        });
    });
});
