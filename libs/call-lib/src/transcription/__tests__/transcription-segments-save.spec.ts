import type { TranscriptSegment } from '../types/transcript-segment.types';
import { TranscriptionPrismaRepository } from '../repository/transcription.prisma.repository';
import { TranscriptionStoreService } from '../services/transcription.store.service';

/**
 * Запись подписей говорящих в сегменты строки: только колонка `segments` и
 * только если строку не переписали с момента чтения (updated_at тот же) —
 * повторное распознавание, закончившееся во время разметки, не затирается.
 */

const SEGMENTS: TranscriptSegment[] = [
    { startSec: 0, endSec: 2, speaker: 'manager', text: 'Добрый день' },
    { startSec: 3, endSec: 4, speaker: 'client', text: 'Слушаю' },
];

const READ_AT = new Date('2026-12-01T10:00:00.000Z');

describe('сохранение сегментов с подписями говорящих', () => {
    it('хранилище передаёт сегменты и момент чтения репозиторию, отдаёт его ответ', async () => {
        const repository = {
            updateSegmentsIfUnchanged: jest.fn().mockResolvedValue(true),
        };
        const store = new TranscriptionStoreService(repository as never);

        await expect(store.saveSegments('42', SEGMENTS, READ_AT)).resolves.toBe(
            true,
        );
        expect(repository.updateSegmentsIfUnchanged).toHaveBeenCalledWith(
            '42',
            SEGMENTS,
            READ_AT,
        );
    });

    it('Prisma: только колонка segments, условие — id и updated_at прочитанной строки', async () => {
        const updateMany = jest.fn().mockResolvedValue({ count: 1 });
        const repository = new TranscriptionPrismaRepository({
            transcription: { updateMany },
        } as never);

        await expect(
            repository.updateSegmentsIfUnchanged('42', SEGMENTS, READ_AT),
        ).resolves.toBe(true);
        expect(updateMany).toHaveBeenCalledWith({
            where: { id: BigInt(42), updated_at: READ_AT },
            data: { segments: SEGMENTS },
        });
    });

    it('строку переписали после чтения (ни одной строки не обновлено) — false', async () => {
        const repository = new TranscriptionPrismaRepository({
            transcription: {
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
        } as never);

        await expect(
            repository.updateSegmentsIfUnchanged('42', SEGMENTS, READ_AT),
        ).resolves.toBe(false);
    });
});
