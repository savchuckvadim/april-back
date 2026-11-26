import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';
import { TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT } from '../types/transcription-conversation.types';

/**
 * Кандидаты в записи одного разговора (склейка записей): условия запроса к
 * таблице расшифровок, приведение полей и обёртка в хранилище. Подставной
 * Prisma-клиент: настоящей базы нет.
 */
const DOMAIN = 'garant.bitrix24.ru';
const KEY = { userId: '17', entityType: 'deal', entityId: '9001' };
const FROM = new Date('2026-11-20T00:00:00Z');
const TO = new Date('2026-11-21T00:00:00Z');

interface CandidateRow {
    id: bigint;
    activity_id: string | null;
    call_started_at: Date | null;
    duration: string | null;
}

/** Поля строки, которые тест меняет. */
type RowOverrides = { [K in keyof CandidateRow]?: CandidateRow[K] };

const row = (over: RowOverrides = {}): CandidateRow => ({
    id: BigInt(101),
    activity_id: '5001',
    call_started_at: new Date('2026-11-20T10:00:00Z'),
    duration: '120',
    ...over,
});

/** Запрос к findMany: то, что проверяют тесты. */
interface FindManyArgs {
    where: Record<string, unknown>;
    select: Record<string, true>;
    orderBy: unknown;
    take: number;
}

/** Prisma с одним findMany, который вернёт переданные строки. */
function prismaWith(rows: CandidateRow[]) {
    const findMany = jest
        .fn<Promise<CandidateRow[]>, [FindManyArgs]>()
        .mockResolvedValue(rows);

    return { prisma: { transcription: { findMany } }, findMany };
}

describe('TranscriptionPrismaRepository.findConversationCandidates', () => {
    it('условия: домен, готовая расшифровка, менеджер, сущность, отрезок времени звонка', async () => {
        const { prisma, findMany } = prismaWith([]);
        const repository = new TranscriptionPrismaRepository(prisma as never);

        await repository.findConversationCandidates(DOMAIN, KEY, FROM, TO);

        expect(findMany).toHaveBeenCalledTimes(1);
        expect(findMany.mock.calls[0][0].where).toEqual({
            domain: DOMAIN,
            status: 'done',
            user_id: '17',
            entity_type: 'deal',
            entity_id: '9001',
            call_started_at: { gte: FROM, lte: TO },
        });
    });

    it('берёт только лёгкие колонки: без text и segments', async () => {
        const { prisma, findMany } = prismaWith([]);

        await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        const { select } = findMany.mock.calls[0][0];
        expect(select).toEqual({
            id: true,
            activity_id: true,
            call_started_at: true,
            duration: true,
        });
        expect(select).not.toHaveProperty('text');
        expect(select).not.toHaveProperty('segments');
    });

    it('порядок: по времени звонка, затем по номеру; предел строк — 50', async () => {
        const { prisma, findMany } = prismaWith([]);

        await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        const query = findMany.mock.calls[0][0];
        expect(query.orderBy).toEqual([
            { call_started_at: 'asc' },
            { id: 'asc' },
        ]);
        expect(query.take).toBe(50);
        expect(TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT).toBe(50);
    });

    it('приводит номер (BigInt) и длительность (строка секунд) к числам', async () => {
        const { prisma } = prismaWith([row()]);

        const result = await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        expect(result).toEqual([
            {
                id: 101,
                activityId: '5001',
                callStartedAt: new Date('2026-11-20T10:00:00Z'),
                durationSec: 120,
            },
        ]);
        expect(typeof result[0].id).toBe('number');
    });

    it('мусорная, пустая, нулевая и отрицательная длительность — null', async () => {
        const { prisma } = prismaWith([
            row({ id: BigInt(1), duration: 'abc' }),
            row({ id: BigInt(2), duration: null }),
            row({ id: BigInt(3), duration: '-30' }),
            row({ id: BigInt(4), duration: '0' }),
            row({ id: BigInt(5), duration: '' }),
        ]);

        const result = await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        expect(result.map(item => item.id)).toEqual([1, 2, 3, 4, 5]);
        expect(result.map(item => item.durationSec)).toEqual([
            null,
            null,
            null,
            null,
            null,
        ]);
    });

    it('номер активности и время звонка передаются как есть, в том числе пустые', async () => {
        const { prisma } = prismaWith([
            row({ activity_id: null, call_started_at: null }),
        ]);

        const result = await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        expect(result[0].activityId).toBeNull();
        expect(result[0].callStartedAt).toBeNull();
    });

    it('порядок строк из базы сохраняется', async () => {
        const { prisma } = prismaWith([
            row({ id: BigInt(7) }),
            row({ id: BigInt(3) }),
        ]);

        const result = await new TranscriptionPrismaRepository(
            prisma as never,
        ).findConversationCandidates(DOMAIN, KEY, FROM, TO);

        expect(result.map(item => item.id)).toEqual([7, 3]);
    });

    it('ошибка базы пробрасывается вызывающему', async () => {
        const findMany = jest.fn().mockRejectedValue(new Error('база упала'));
        const repository = new TranscriptionPrismaRepository({
            transcription: { findMany },
        } as never);

        await expect(
            repository.findConversationCandidates(DOMAIN, KEY, FROM, TO),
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
            },
        ];
        const repository = {
            findConversationCandidates: jest.fn().mockResolvedValue(candidates),
        };
        const service = new TranscriptionStoreService(repository as never);

        await expect(
            service.findConversationCandidates(DOMAIN, KEY, FROM, TO),
        ).resolves.toBe(candidates);
        expect(repository.findConversationCandidates).toHaveBeenCalledWith(
            DOMAIN,
            KEY,
            FROM,
            TO,
        );
    });
});
