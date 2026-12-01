import type { TranscriptSegment } from '../types/transcript-segment.types';
import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';

/**
 * Запись подписей говорящих в сегменты строки: только колонка `segments` —
 * статус, текст и updated_at не меняются (это не новый результат обработки).
 */

const SEGMENTS: TranscriptSegment[] = [
    { startSec: 0, endSec: 2, speaker: 'manager', text: 'Добрый день' },
    { startSec: 3, endSec: 4, speaker: 'client', text: 'Слушаю' },
];

describe('сохранение сегментов с подписями говорящих', () => {
    it('хранилище передаёт сегменты репозиторию как есть', async () => {
        const repository = {
            updateSegments: jest.fn().mockResolvedValue(undefined),
        };
        const store = new TranscriptionStoreService(repository as never);

        await store.saveSegments('42', SEGMENTS);

        expect(repository.updateSegments).toHaveBeenCalledWith('42', SEGMENTS);
    });

    it('Prisma: обновляется только колонка segments строки по id', async () => {
        const update = jest.fn().mockResolvedValue({});
        const repository = new TranscriptionPrismaRepository({
            transcription: { update },
        } as never);

        await repository.updateSegments('42', SEGMENTS);

        expect(update).toHaveBeenCalledWith({
            where: { id: BigInt(42) },
            data: { segments: SEGMENTS },
        });
    });
});
