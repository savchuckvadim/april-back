import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';
import { TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT } from '../types/transcription-conversation.types';

/**
 * Кандидаты в записи одного разговора (склейка записей): условия двух
 * запросов к таблице расшифровок (до звонка-якоря и после него), приведение
 * полей, порядок и обёртка в хранилище. Подставной Prisma-клиент: настоящей
 * базы нет.
 */
const DOMAIN = 'garant.bitrix24.ru';
const FROM = new Date('2026-11-20T00:00:00Z');
const AROUND = new Date('2026-11-20T10:00:00Z');
const TO = new Date('2026-11-21T00:00:00Z');
const QUERY = { userId: '17', around: AROUND, from: FROM, to: TO };

interface CandidateRow {
    id: bigint;
    activity_id: string | null;
    call_started_at: Date | null;
    duration: string | null;
    entity_type: string | null;
    entity_id: string | null;
}

/** Поля строки, которые тест меняет. */
type RowOverrides = { [K in keyof CandidateRow]?: CandidateRow[K] };

const row = (over: RowOverrides = {}): CandidateRow => ({
    id: BigInt(101),
    activity_id: '5001',
    call_started_at: new Date('2026-11-20T10:00:00Z'),
    duration: '120',
    entity_type: 'deal',
    entity_id: '9001',
    ...over,
});

/** Запрос к findMany: то, что проверяют тесты. */
interface FindManyArgs {
    where: Record<string, unknown>;
    select: Record<string, true>;
    orderBy: unknown;
    take: number;
}

/**
 * Prisma с одним findMany: первый вызов (записи до якоря) вернёт `before`,
 * второй (после якоря) — `after`.
 */
function prismaWith(before: CandidateRow[], after: CandidateRow[] = []) {
    const findMany = jest
        .fn<Promise<CandidateRow[]>, [FindManyArgs]>()
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(after);

    return { prisma: { transcription: { findMany } }, findMany };
}

const repositoryOf = (prisma: unknown) =>
    new TranscriptionPrismaRepository(prisma as never);

describe('TranscriptionPrismaRepository.findConversationCandidates', () => {
    it('два запроса: до якоря (включая его время) и после — домен, готовая расшифровка, менеджер; сущность не ограничивается', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(DOMAIN, QUERY);

        expect(findMany).toHaveBeenCalledTimes(2);
        expect(findMany.mock.calls[0][0].where).toEqual({
            domain: DOMAIN,
            status: 'done',
            user_id: '17',
            call_started_at: { gte: FROM, lte: AROUND },
        });
        expect(findMany.mock.calls[1][0].where).toEqual({
            domain: DOMAIN,
            status: 'done',
            user_id: '17',
            call_started_at: { gt: AROUND, lte: TO },
        });
    });

    it('берёт только лёгкие колонки с сущностью CRM: без text и segments', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(DOMAIN, QUERY);

        for (const [args] of findMany.mock.calls) {
            expect(args.select).toEqual({
                id: true,
                activity_id: true,
                call_started_at: true,
                duration: true,
                entity_type: true,
                entity_id: true,
            });
            expect(args.select).not.toHaveProperty('text');
            expect(args.select).not.toHaveProperty('segments');
        }
    });

    it('ближайшие к якорю: до него — от поздних к ранним, после — от ранних к поздним; предел 50 с каждой стороны', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(DOMAIN, QUERY);

        const [before, after] = findMany.mock.calls.map(([args]) => args);
        expect(before.orderBy).toEqual([
            { call_started_at: 'desc' },
            { id: 'desc' },
        ]);
        expect(after.orderBy).toEqual([
            { call_started_at: 'asc' },
            { id: 'asc' },
        ]);
        expect(before.take).toBe(50);
        expect(after.take).toBe(50);
        expect(TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT).toBe(50);
    });

    it('итог — по порядку звонков: ранние развёрнуты, за ними поздние', async () => {
        const { prisma } = prismaWith(
            [row({ id: BigInt(3) }), row({ id: BigInt(2) })],
            [row({ id: BigInt(4) }), row({ id: BigInt(5) })],
        );

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            QUERY,
        );

        expect(result.map(item => item.id)).toEqual([2, 3, 4, 5]);
    });

    it('строки из базы не меняются (развёрнута копия)', async () => {
        const before = [row({ id: BigInt(3) }), row({ id: BigInt(2) })];
        const { prisma } = prismaWith(before);

        await repositoryOf(prisma).findConversationCandidates(DOMAIN, QUERY);

        expect(before.map(item => item.id)).toEqual([BigInt(3), BigInt(2)]);
    });

    it('приводит номер (BigInt) и длительность (строка секунд) к числам, сущность — как есть', async () => {
        const { prisma } = prismaWith([row()]);

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            QUERY,
        );

        expect(result).toEqual([
            {
                id: 101,
                activityId: '5001',
                callStartedAt: new Date('2026-11-20T10:00:00Z'),
                durationSec: 120,
                entityType: 'deal',
                entityId: '9001',
            },
        ]);
        expect(typeof result[0].id).toBe('number');
    });

    it('мусорная, пустая, нулевая и отрицательная длительность — null', async () => {
        const { prisma } = prismaWith([
            row({ id: BigInt(5), duration: '' }),
            row({ id: BigInt(4), duration: '0' }),
            row({ id: BigInt(3), duration: '-30' }),
            row({ id: BigInt(2), duration: null }),
            row({ id: BigInt(1), duration: 'abc' }),
        ]);

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            QUERY,
        );

        expect(result.map(item => item.id)).toEqual([1, 2, 3, 4, 5]);
        expect(result.map(item => item.durationSec)).toEqual([
            null,
            null,
            null,
            null,
            null,
        ]);
    });

    it('номер активности, время звонка и сущность передаются как есть, в том числе пустые', async () => {
        const { prisma } = prismaWith([
            row({
                activity_id: null,
                call_started_at: null,
                entity_type: null,
                entity_id: null,
            }),
        ]);

        const [result] = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            QUERY,
        );

        expect(result.activityId).toBeNull();
        expect(result.callStartedAt).toBeNull();
        expect(result.entityType).toBeNull();
        expect(result.entityId).toBeNull();
    });

    it('ошибка базы пробрасывается вызывающему', async () => {
        const findMany = jest.fn().mockRejectedValue(new Error('база упала'));
        const repository = repositoryOf({ transcription: { findMany } });

        await expect(
            repository.findConversationCandidates(DOMAIN, QUERY),
        ).rejects.toThrow('база упала');
    });
});

describe('TranscriptionStoreService.findConversationCandidates', () => {
    it('передаёт условия в репозиторий и отдаёт его ответ', async () => {
        const candidates = [
            {
                id: 101,
                activityId: '5001',
                callStartedAt: FROM,
                durationSec: 60,
                entityType: 'deal',
                entityId: '9001',
            },
        ];
        const repository = {
            findConversationCandidates: jest.fn().mockResolvedValue(candidates),
        };
        const service = new TranscriptionStoreService(repository as never);

        await expect(
            service.findConversationCandidates(DOMAIN, QUERY),
        ).resolves.toBe(candidates);
        expect(repository.findConversationCandidates).toHaveBeenCalledWith(
            DOMAIN,
            QUERY,
        );
    });
});
