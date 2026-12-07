/**
 * Кусок (или хвост куска) — распознавателям по очереди, пока кто-то не
 * справится. Общий для куска и дораспознавания хвоста: маршрут один.
 */
import type {
    ChunkAttempt,
    ChunkInfo,
    ChunkRecognition,
} from './chunked-transcription.types';

export interface AttemptSuccess {
    provider: string;
    recognition: ChunkRecognition;
}

export interface AttemptsFailure {
    /** «Провайдер: ошибка» по каждой попытке. */
    errors: string[];
}

/** Отказ распознавателя: имя, текст ошибки и кто пробует следующим. */
export type AttemptFailureHook = (
    provider: string,
    message: string,
    next: string | undefined,
) => void;

export const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

export const isAttemptsFailure = (
    result: AttemptSuccess | AttemptsFailure,
): result is AttemptsFailure => 'errors' in result;

export async function runChunkAttempts(
    attempts: readonly ChunkAttempt[],
    buffer: Buffer,
    fileName: string,
    info: ChunkInfo,
    onFailure: AttemptFailureHook,
): Promise<AttemptSuccess | AttemptsFailure> {
    const errors: string[] = [];
    for (const [position, attempt] of attempts.entries()) {
        try {
            const recognition = await attempt.transcribe(
                buffer,
                fileName,
                info,
            );
            return { provider: attempt.provider, recognition };
        } catch (error) {
            const message = errorText(error);
            errors.push(`${attempt.provider}: ${message}`);
            onFailure(
                attempt.provider,
                message,
                attempts[position + 1]?.provider,
            );
        }
    }
    return { errors };
}
