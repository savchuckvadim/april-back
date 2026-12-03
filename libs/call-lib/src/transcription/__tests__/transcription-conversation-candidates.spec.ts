import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';
import {
    TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
    TRANSCRIPTION_CONVERSATION_MANAGER_CANDIDATES_LIMIT,
} from '../types/transcription-conversation.types';

/**
 * Кандидаты в записи одного разговора (склейка записей): условия одного
 * запроса к таблице расшифровок — по одной сущности CRM (как до перезвона из
 * другой карточки) или по менеджеру, — приведение полей и обёртка в
 * хранилище. Подставной Prisma-клиент: настоящей базы нет.
 */
const DOMAIN = 'garant.bitrix24.ru';
const FROM = new Date('2026-11-20T00:00:00Z');
const TO = new Date('2026-11-21T00:00:00Z');
const BY_ENTITY = {
    userId: '17',
    entity: { type: 'deal', id: '9001' },
    from: FROM,
    to: TO,
};
const BY_MANAGER = { ...BY_ENTITY, entity: null };

interface CandidateRow {
    id: bigint;
    activity_id: string | null;
    call_started_at: Date | null;
    duration: string | null;
    entity_type: string | null;
    entity_id: string | null;
    entity_name: string | null;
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
    entity_name: null,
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

const repositoryOf = (prisma: unknown) =>
    new TranscriptionPrismaRepository(prisma as never);

describe('TranscriptionPrismaRepository.findConversationCandidates', () => {
    it('по одной сущности — один запрос прежней формы: домен, готовая расшифровка, менеджер, сущность, отрезок, предел 50', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_ENTITY,
        );

        expect(findMany).toHaveBeenCalledTimes(1);
        const [query] = findMany.mock.calls[0];
        expect(query.where).toEqual({
            domain: DOMAIN,
            status: 'done',
            user_id: '17',
            entity_type: 'deal',
            entity_id: '9001',
            call_started_at: { gte: FROM, lte: TO },
        });
        expect(query.orderBy).toEqual([
            { call_started_at: 'asc' },
            { id: 'asc' },
        ]);
        expect(query.take).toBe(50);
        expect(TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT).toBe(50);
    });

    it('по менеджеру — тоже один запрос: без условия на сущность, предел 200', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_MANAGER,
        );

        expect(findMany).toHaveBeenCalledTimes(1);
        const [query] = findMany.mock.calls[0];
        expect(query.where).toEqual({
            domain: DOMAIN,
            status: 'done',
            user_id: '17',
            call_started_at: { gte: FROM, lte: TO },
        });
        expect(query.take).toBe(200);
        expect(TRANSCRIPTION_CONVERSATION_MANAGER_CANDIDATES_LIMIT).toBe(200);
    });

    it('берёт только лёгкие колонки с сущностью CRM: без text и segments', async () => {
        const { prisma, findMany } = prismaWith([]);

        await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_MANAGER,
        );

        const { select } = findMany.mock.calls[0][0];
        expect(select).toEqual({
            id: true,
            activity_id: true,
            call_started_at: true,
            duration: true,
            entity_type: true,
            entity_id: true,
            entity_name: true,
        });
        expect(select).not.toHaveProperty('text');
        expect(select).not.toHaveProperty('segments');
    });

    it('приводит номер (BigInt) и длительность (строка секунд) к числам, сущность — как есть', async () => {
        const { prisma } = prismaWith([row({ entity_name: 'ООО Ромашка' })]);

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_MANAGER,
        );

        expect(result).toEqual([
            {
                id: 101,
                activityId: '5001',
                callStartedAt: new Date('2026-11-20T10:00:00Z'),
                durationSec: 120,
                entityType: 'deal',
                entityId: '9001',
                entityName: 'ООО Ромашка',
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

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_ENTITY,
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
            BY_MANAGER,
        );

        expect(result.activityId).toBeNull();
        expect(result.callStartedAt).toBeNull();
        expect(result.entityType).toBeNull();
        expect(result.entityId).toBeNull();
        expect(result.entityName).toBeNull();
    });

    it('порядок строк из базы сохраняется', async () => {
        const { prisma } = prismaWith([
            row({ id: BigInt(7) }),
            row({ id: BigInt(3) }),
        ]);

        const result = await repositoryOf(prisma).findConversationCandidates(
            DOMAIN,
            BY_ENTITY,
        );

        expect(result.map(item => item.id)).toEqual([7, 3]);
    });

    it('ошибка базы пробрасывается вызывающему', async () => {
        const findMany = jest.fn().mockRejectedValue(new Error('база упала'));
        const repository = repositoryOf({ transcription: { findMany } });

        await expect(
            repository.findConversationCandidates(DOMAIN, BY_ENTITY),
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
                entityName: null,
            },
        ];
        const repository = {
            findConversationCandidates: jest.fn().mockResolvedValue(candidates),
        };
        const service = new TranscriptionStoreService(repository as never);

        await expect(
            service.findConversationCandidates(DOMAIN, BY_ENTITY),
        ).resolves.toBe(candidates);
        expect(repository.findConversationCandidates).toHaveBeenCalledWith(
            DOMAIN,
            BY_ENTITY,
        );
    });
});
