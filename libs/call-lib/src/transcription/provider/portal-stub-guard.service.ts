import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { isPortalStubTranscript } from '../lib/portal-stub-transcript.util';
import { PortalStubTranscriptError } from './portal-stub.errors';
import {
    YandexSubmissionGuard,
    type YandexCallRef,
} from './yandex-submission-guard.service';

/** Не больше стольких заглушек подряд по одному звонку, дальше сканер его не берёт. */
export const PORTAL_STUB_LIMIT = 3;
export const PORTAL_STUB_WINDOW_SEC = 72 * 3600;

const PREFIX = 'portal-stub';
export const portalStubKeys = {
    count: (call: string): string => `${PREFIX}:count:${call}`,
    alert: (call: string): string => `${PREFIX}:alert:${call}`,
} as const;

/** Счётчик заглушек: +1, срок окна ставится первой — одним шагом. */
const INCR_IN_WINDOW = `local n = redis.call('incr', KEYS[1]) if n == 1 then redis.call('expire', KEYS[1], ARGV[1]) end return n`;

/** Звонок, у которого распознавание вернуло заглушку. */
export type PortalStubCall = Pick<YandexCallRef, 'key' | 'domain' | 'label'>;

/**
 * Страж записей-заглушек портала (28.11.2026). Распознавание, вернувшее
 * вместо разговора служебную фразу портала, — сбой: строка получает
 * `error`, классификация и разбор не запускаются. Счётчик заглушек подряд
 * по звонку — в Redis (72 часа, как у стража отправок в Яндекс):
 * - пока заглушек меньше лимита, звонок снова берёт сканер;
 * - на последней в журнал и Telegram уходит одно предупреждение, дальше
 *   сканер звонок не берёт (см. {@link exhaustedKeys});
 * - сохранённая операция Яндекса забывается: следующая попытка отправит
 *   запись заново, а не продолжит ждать результат прежней заглушки.
 * Счётчик не сбрасывается ни удачным распознаванием, ни повторным
 * распознаванием из админки: он сам истекает через 72 часа.
 */
@Injectable()
export class PortalStubGuard {
    private readonly logger = new Logger(PortalStubGuard.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly yandexGuard: YandexSubmissionGuard,
    ) {}

    /**
     * Проверка итога распознавания: заглушка — учёт попытки и отказ
     * ({@link PortalStubTranscriptError}); обычный текст — ничего.
     */
    async assertNotStub(text: string, call: PortalStubCall): Promise<void> {
        if (!isPortalStubTranscript(text)) return;
        const attempt = await this.recordStub(call);
        await this.yandexGuard
            .forgetOperation(call)
            .catch((error: Error) =>
                this.logger.warn(
                    `Операция Яндекса звонка ${call.label} не забыта: ${error.message}`,
                ),
            );
        throw new PortalStubTranscriptError(
            call.label,
            Math.min(attempt, PORTAL_STUB_LIMIT),
            PORTAL_STUB_LIMIT,
        );
    }

    /** Ключи звонков, у которых заглушек набралось на лимит. */
    async exhaustedKeys(keys: readonly string[]): Promise<Set<string>> {
        if (!keys.length) return new Set();
        const counts = await this.redisService
            .getClient()
            .mget(...keys.map(portalStubKeys.count));
        return new Set(
            keys.filter(
                (_, index) => Number(counts[index] ?? 0) >= PORTAL_STUB_LIMIT,
            ),
        );
    }

    /** Номер заглушки по звонку; на лимите — одно предупреждение на звонок. */
    private async recordStub(call: PortalStubCall): Promise<number> {
        const redis = this.redisService.getClient();
        const attempt = Number(
            await redis.eval(
                INCR_IN_WINDOW,
                1,
                portalStubKeys.count(call.key),
                PORTAL_STUB_WINDOW_SEC,
            ),
        );
        if (attempt < PORTAL_STUB_LIMIT) {
            this.logger.warn(
                `Портал отдал заглушку вместо записи звонка ${call.label} (${call.domain}), ` +
                    `заглушка ${attempt} из ${PORTAL_STUB_LIMIT} — расшифровка не принята, звонок возьмётся следующим обходом`,
            );
            return attempt;
        }
        const firstAlert = await redis
            .set(
                portalStubKeys.alert(call.key),
                '1',
                'EX',
                PORTAL_STUB_WINDOW_SEC,
                'NX',
            )
            .catch(() => 'OK' as const);
        const message =
            `Портал отдаёт заглушку вместо записи звонка ${call.label} (${call.domain}) ` +
            `${PORTAL_STUB_LIMIT} раза подряд — разбор не выполнен. ` +
            'Проверьте запись в деле; когда запись появится, звонок можно перераспознать из админки.';
        if (firstAlert !== null) {
            this.logger.warn(message, {
                telegram: true,
                domain: call.domain,
                call: call.key,
            });
        } else {
            this.logger.warn(message);
        }
        return attempt;
    }
}
