import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';

/**
 * История звонков по нескольким CRM-сущностям сразу (связка сделок клиента
 * — правило разбора client_story, 07.12.2026): done-строки любой из пар
 * (тип, id), новые первыми, без текущей.
 */
const DOMAIN = 'garant.bitrix24.ru';
const ENTITIES = [
    { entityType: 'deal', entityId: '300' },
    { entityType: 'deal', entityId: '100' },
];

describe('TranscriptionPrismaRepository.findRecentByEntities', () => {
    it('условие — любая из пар, без текущей строки, новые первыми', async () => {
        const findMany = jest.fn().mockResolvedValue([]);
        const repository = new TranscriptionPrismaRepository({
            transcription: { findMany },
        } as never);

        await repository.findRecentByEntities(DOMAIN, ENTITIES, '200', 8);

        expect(findMany).toHaveBeenCalledWith({
            where: {
                status: 'done',
                domain: DOMAIN,
                OR: [
                    { entity_type: 'deal', entity_id: '300' },
                    { entity_type: 'deal', entity_id: '100' },
                ],
                id: { not: BigInt(200) },
            },
            orderBy: { id: 'desc' },
            take: 8,
        });
    });

    it('пар нет — пусто без запроса', async () => {
        const findMany = jest.fn();
        const repository = new TranscriptionPrismaRepository({
            transcription: { findMany },
        } as never);

        await expect(
            repository.findRecentByEntities(DOMAIN, [], null, 8),
        ).resolves.toEqual([]);
        expect(findMany).not.toHaveBeenCalled();
    });
});

describe('TranscriptionStoreService.findRecentByEntities', () => {
    it('пар нет — без обращения к репозиторию; есть — проксирует', async () => {
        const repository = {
            findRecentByEntities: jest.fn().mockResolvedValue([]),
        };
        const service = new TranscriptionStoreService(repository as never);

        await expect(
            service.findRecentByEntities(DOMAIN, [], '200'),
        ).resolves.toEqual([]);
        expect(repository.findRecentByEntities).not.toHaveBeenCalled();

        await service.findRecentByEntities(DOMAIN, ENTITIES, '200', 8);
        expect(repository.findRecentByEntities).toHaveBeenCalledWith(
            DOMAIN,
            ENTITIES,
            '200',
            8,
        );
    });
});
