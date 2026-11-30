import type { ConfigService } from '@nestjs/config';
import type { JobOptions } from 'bull';
import { transcribeJobTimeoutMs } from '@lib/call-lib';

/** Срок задания по умолчанию, мс, когда env CALL_REPORT_JOB_TIMEOUT_MS не задан. */
const DEFAULT_JOB_TIMEOUT_MS = 45 * 60_000;
/** Пауза перед второй попыткой задания распознавания. */
const RETRY_DELAY_MS = 60_000;

const envNumber = (config: ConfigService, key: string, fallback: number) => {
    const parsed = Number(config.get<string>(key));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Опции задания TRANSCRIBE: две попытки, пауза 60 с. Срок — не меньше
 * полного ожидания Яндекса (слот + опрос): Bull по таймауту не останавливает
 * обработчик, а запускает вторую попытку рядом с первой — та отправляла
 * звонок в Яндекс повторно (19.11.2026). Один набор для сканера и для
 * повторного распознавания из админки.
 */
export function transcribeJobOptions(
    config: ConfigService,
): Omit<JobOptions, 'jobId'> {
    return {
        attempts: 2,
        backoff: { type: 'fixed', delay: RETRY_DELAY_MS },
        timeout: transcribeJobTimeoutMs(
            key => config.get<string>(key),
            envNumber(
                config,
                'CALL_REPORT_JOB_TIMEOUT_MS',
                DEFAULT_JOB_TIMEOUT_MS,
            ),
        ),
        removeOnComplete: true,
        removeOnFail: true,
    };
}
