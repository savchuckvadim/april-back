import { Injectable, Logger, Optional } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { ChunkProgressStore, type DoneChunk } from './chunk-progress.store';
import { isAttemptsFailure, runChunkAttempts } from './chunk-attempts.util';
import { runChunkPool } from './chunk-pool.util';
import {
    chunkFileName,
    chunkSummaryLine,
    countProviders,
    providerSeconds,
    summarizeTails,
    tailAlertLine,
    tailProviderChunks,
} from './chunk-report.util';
import { stitchChunkTranscripts } from './chunk-stitch.util';
import { ChunkTailRecovery } from './chunk-tail-recovery';
import { ChunkTranscriptionError } from './chunk-transcription.error';
import type {
    ChunkedTranscriptionResult,
    TranscribeChunkedInput,
} from './chunked-transcription.types';
import { splitMp3, type Mp3Chunk } from './mp3-split.util';

/** Распознанный кусок вместе с его границами в записи. */
type RecognizedPart = DoneChunk & Pick<Mp3Chunk, 'startSec' | 'endSec'>;

/**
 * Распознавание длинного звонка кусками (19.11.2026: длинные звонки целиком
 * уходили в платный Яндекс — бесплатные распознаватели не укладывались в
 * срок ответа на час записи).
 *
 * Запись режется по кадрам MP3 (mp3-split.util), куски распознаются не
 * больше `parallel` одновременно; каждый кусок — по списку распознавателей
 * по очереди, пока кто-то не справится. Не справился никто — ошибка звонка
 * с номером куска, новые куски не начинаются. Готовые куски сразу ложатся
 * в Redis (chunk-progress.store): повторный запуск звонка распознаёт только
 * оставшиеся — в том числе не платит Яндексу второй раз за его куски.
 * Склейка — chunk-stitch.util, после неё прогресс удаляется. Перед
 * склейкой у каждого куска один раз проверяется хвост: распознаватель не
 * вернул конец куска — хвост дораспознаётся (chunk-tail-recovery).
 *
 * Кто распознаёт куски, решает вызывающий (маршрутизатор): сервис не знает
 * ни провайдеров, ни Битрикса, в `this` — только Redis.
 */
@Injectable()
export class ChunkedTranscriptionService {
    private readonly logger = new Logger(ChunkedTranscriptionService.name);

    constructor(@Optional() private readonly redis?: RedisService) {}

    /** null — запись не MP3 (или битая): резать нельзя, распознавать целиком. */
    async transcribeChunked(
        input: TranscribeChunkedInput,
    ): Promise<ChunkedTranscriptionResult | null> {
        if (input.attempts.length === 0) {
            throw new Error(
                `Звонок ${input.callKey}: не задано ни одного распознавателя кусков`,
            );
        }
        const chunks = splitMp3(input.audio, {
            chunkSec: input.chunkSec,
            overlapSec: input.overlapSec,
        });
        if (!chunks) {
            this.logger.warn(
                `Звонок ${input.callKey}: запись ${input.fileName} не разобрана как MP3 — резать нельзя, распознаём целиком`,
            );
            return null;
        }

        const startedAt = Date.now();
        const progress = new ChunkProgressStore(
            this.redis,
            input.callKey,
            this.logger,
        );
        const ready = await progress.load({
            chunkSec: input.chunkSec,
            overlapSec: input.overlapSec,
            chunks: chunks.length,
            bytes: input.audio.length,
        });
        this.logger.log(
            `Звонок ${input.callKey}: ${chunks.length} кусков по ${input.chunkSec} с ` +
                `(нахлёст ${input.overlapSec} с, одновременно ${input.parallel}), ` +
                `готовых из прошлого запуска ${ready.size}`,
        );

        const tails = new ChunkTailRecovery({
            callKey: input.callKey,
            fileName: input.fileName,
            audio: input.audio,
            count: chunks.length,
            recordingEndSec: chunks[chunks.length - 1].endSec,
            attempts: input.attempts,
            logger: this.logger,
        });
        const parts = await runChunkPool(
            chunks.length,
            input.parallel,
            async (index): Promise<RecognizedPart> => {
                const chunk = chunks[index];
                const done = await this.withTail(
                    chunk,
                    ready.get(index) ??
                        (await this.recognize(
                            chunk,
                            chunks.length,
                            input,
                            progress,
                        )),
                    tails,
                    progress,
                );
                return {
                    ...done,
                    startSec: chunk.startSec,
                    endSec: chunk.endSec,
                };
            },
        );

        const stitched = stitchChunkTranscripts(parts);
        await progress.clear();
        const providers = countProviders(parts);
        const checks = parts.map(part => part.tail);
        const tailsSummary = summarizeTails(checks);
        this.logger.log(
            chunkSummaryLine({
                callKey: input.callKey,
                chunks: chunks.length,
                chunkSec: input.chunkSec,
                providers,
                elapsedMs: Date.now() - startedAt,
                reused: ready.size,
                untimed: stitched.untimed,
                tails: tailsSummary,
            }),
        );
        // Пока правка новая — каждый звонок с потерянным концом куска уходит
        // в Telegram одним сообщением (решение владельца 07.12.2026).
        const alert = tailAlertLine(input.callKey, chunks.length, checks);
        if (alert) this.logger.warn(alert, { telegram: true });
        return {
            text: stitched.text,
            segments: stitched.segments,
            chunks: chunks.length,
            providers,
            providerSeconds: providerSeconds([
                ...parts,
                ...tailProviderChunks(checks),
            ]),
            untimed: stitched.untimed,
            tails: tailsSummary,
        };
    }

    /**
     * Хвост куска проверяется один раз: итог проверки (и влитый хвост)
     * сохраняется в прогресс — повторный запуск звонка его не повторяет.
     */
    private async withTail(
        chunk: Mp3Chunk,
        done: DoneChunk,
        tails: ChunkTailRecovery,
        progress: ChunkProgressStore,
    ): Promise<DoneChunk> {
        if (done.tail) return done;
        const checked = await tails.check(chunk, done);
        await progress.saveDone(chunk.index, checked);
        return checked;
    }

    /** Кусок — распознавателям по очереди; первый успех сохраняется в прогресс. */
    private async recognize(
        chunk: Mp3Chunk,
        count: number,
        input: TranscribeChunkedInput,
        progress: ChunkProgressStore,
    ): Promise<DoneChunk> {
        const result = await runChunkAttempts(
            input.attempts,
            chunk.buffer,
            chunkFileName(input.fileName, chunk.index, count),
            {
                index: chunk.index,
                count,
                startSec: chunk.startSec,
                endSec: chunk.endSec,
            },
            (provider, message, next) =>
                this.logger.warn(
                    `Звонок ${input.callKey}, кусок ${chunk.index + 1} из ${count}: ` +
                        `${provider} не справился (${message})` +
                        (next ? ` — пробуем ${next}` : ''),
                ),
        );
        if (!isAttemptsFailure(result)) {
            const done: DoneChunk = {
                provider: result.provider,
                text: result.recognition.text,
                segments: result.recognition.segments,
            };
            await progress.saveDone(chunk.index, done);
            return done;
        }
        await progress.saveFailed(chunk.index, result.errors);
        throw new ChunkTranscriptionError(
            input.callKey,
            chunk.index,
            count,
            result.errors,
            chunk.startSec,
            chunk.endSec,
        );
    }
}
