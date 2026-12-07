import type { Logger } from '@nestjs/common';
import { formatTimecode } from '../types/transcript-segment.types';
import { isAttemptsFailure, runChunkAttempts } from './chunk-attempts.util';
import type { DoneChunk } from './chunk-progress.store';
import { chunkFileName } from './chunk-report.util';
import { tailLimit } from './chunk-tail.constants';
import type { TailCheck } from './chunk-tail.types';
import {
    countWords,
    isTailLost,
    measureTailLoss,
    mergeTailSegments,
    residualLoss,
    tailRange,
    type TailLoss,
    type TailRange,
} from './chunk-tail.util';
import type { ChunkAttempt } from './chunked-transcription.types';
import {
    createMp3Cutter,
    type Mp3Chunk,
    type Mp3Piece,
} from './mp3-split.util';

/** Звонок, куски которого проверяются. */
export interface ChunkTailContext {
    callKey: string;
    fileName: string;
    audio: Buffer;
    /** Сколько кусков у звонка. */
    count: number;
    /** Конец записи (конец последнего куска), секунд. */
    recordingEndSec: number;
    attempts: readonly ChunkAttempt[];
    logger: Pick<Logger, 'log' | 'warn'>;
}

type Cutter = (fromSec: number, toSec: number) => Mp3Piece;

const seconds = (value: number): number => Math.round(value);

/**
 * Потерянный хвост куска (07.12.2026: распознаватель иногда не возвращает
 * конец куска — пустоты в расшифровке перед границами кусков и в конце
 * записи). Готовый кусок проверяется один раз: конец не покрыт сегментами
 * дольше порога — отрезок от конца текста до конца куска (с запасом из
 * следующего) распознаётся тем же маршрутом, что кусок, и вливается в
 * сегменты куска до склейки. Дораспознанный хвост повторно не проверяется.
 * Ошибка хвоста не роняет звонок: кусок остаётся как был.
 *
 * Не Injectable: создаётся на звонок, держит счётчик предела звонка.
 */
export class ChunkTailRecovery {
    private started = 0;
    private readonly limit: number;
    private cutter: Cutter | null | undefined;

    constructor(private readonly ctx: ChunkTailContext) {
        this.limit = tailLimit(ctx.count);
    }

    /** Кусок с итогом проверки хвоста (и влитым хвостом, если он был). */
    async check(chunk: Mp3Chunk, done: DoneChunk): Promise<DoneChunk> {
        const label = this.label(chunk);
        const loss = measureTailLoss(
            chunk.endSec - chunk.startSec,
            done.segments,
        );
        if (!loss) {
            if (done.text.trim() !== '') {
                this.ctx.logger.log(
                    `${label}: без таймкодов — потерю конца куска проверить нечем`,
                );
            }
            return this.with(done, {
                outcome: 'untimed',
                lostSec: 0,
                uncoveredSec: 0,
            });
        }
        if (!isTailLost(loss)) {
            return this.with(done, {
                outcome: 'covered',
                lostSec: loss.lostSec,
                uncoveredSec: 0,
            });
        }
        const lost = `распознаватель не вернул конец куска — потеряно ${seconds(loss.lostSec)} с (текст до ${seconds(loss.coveredSec)} с из ${seconds(loss.lengthSec)} с)`;
        const cut = this.started < this.limit ? this.cut() : null;
        if (!cut) {
            this.ctx.logger.warn(
                `${label}: ${lost}; дораспознать нельзя — исчерпан предел (${this.limit} на звонок) или запись не режется`,
            );
            return this.with(done, {
                outcome: 'limit',
                lostSec: loss.lostSec,
                uncoveredSec: loss.lostSec,
            });
        }
        this.started += 1;
        const range = tailRange(
            { fromSec: chunk.startSec, toSec: chunk.endSec },
            loss.coveredSec,
            this.ctx.recordingEndSec,
        );
        const piece = cut(range.fromSec, range.toSec);
        this.ctx.logger.warn(
            `${label}: ${lost}; дораспознаём ${formatTimecode(piece.startSec)}–${formatTimecode(piece.endSec)} записи (${seconds(piece.endSec - piece.startSec)} с)`,
        );
        return this.recover(chunk, done, loss, piece);
    }

    private async recover(
        chunk: Mp3Chunk,
        done: DoneChunk,
        loss: TailLoss,
        piece: Mp3Piece,
    ): Promise<DoneChunk> {
        const label = this.label(chunk);
        const range: TailRange = {
            fromSec: piece.startSec,
            toSec: piece.endSec,
        };
        const result = await runChunkAttempts(
            this.ctx.attempts,
            piece.buffer,
            chunkFileName(this.ctx.fileName, chunk.index, this.ctx.count, true),
            {
                index: chunk.index,
                count: this.ctx.count,
                startSec: piece.startSec,
                endSec: piece.endSec,
                tail: true,
            },
            (provider, message, next) =>
                this.ctx.logger.warn(
                    `${label}, хвост: ${provider} не справился (${message})` +
                        (next ? ` — пробуем ${next}` : ''),
                ),
        );
        const failed: TailCheck = {
            outcome: 'failed',
            lostSec: loss.lostSec,
            uncoveredSec: loss.lostSec,
            ...range,
        };
        if (isAttemptsFailure(result)) {
            this.ctx.logger.warn(
                `${label}: хвост дораспознать не удалось (${result.errors.join('; ')}) — расшифровка без него`,
            );
            return this.with(done, failed);
        }
        const { provider, recognition } = result;
        const words = countWords(recognition.segments);
        if (words === 0 && recognition.text.trim() === '') {
            this.ctx.logger.log(
                `${label}: повтор хвоста (${provider}) не дал текста — считаем тишиной`,
            );
            return this.with(done, {
                outcome: 'silent',
                lostSec: loss.lostSec,
                uncoveredSec: loss.lostSec,
                provider,
                words: 0,
                ...range,
            });
        }
        if (words === 0) {
            this.ctx.logger.warn(
                `${label}: хвост распознан ${provider} без таймкодов — поставить текст некуда, расшифровка без него`,
            );
            return this.with(done, { ...failed, provider });
        }
        const segments = mergeTailSegments(
            done.segments ?? [],
            recognition.segments ?? [],
            piece.startSec - chunk.startSec,
            loss.coveredSec,
        );
        const uncoveredSec = residualLoss(loss.lengthSec, segments);
        this.ctx.logger.log(
            `${label}: хвост дораспознан (${provider}) — ${seconds(piece.endSec - piece.startSec)} с, получено слов: ${words}` +
                (uncoveredSec > 0
                    ? `; без текста осталось ${seconds(uncoveredSec)} с`
                    : ''),
        );
        return {
            ...done,
            text: segments.map(segment => segment.text).join(' '),
            segments,
            tail: {
                outcome: 'recovered',
                lostSec: loss.lostSec,
                uncoveredSec,
                provider,
                words,
                ...range,
            },
        };
    }

    private label(chunk: Mp3Chunk): string {
        return `Звонок ${this.ctx.callKey}, кусок ${chunk.index + 1} из ${this.ctx.count}`;
    }

    private with(done: DoneChunk, tail: TailCheck): DoneChunk {
        return { ...done, tail };
    }

    /** Резчик записи — один на звонок, только когда понадобился. */
    private cut(): Cutter | null {
        if (this.cutter === undefined) {
            this.cutter = createMp3Cutter(this.ctx.audio);
        }
        return this.cutter;
    }
}
