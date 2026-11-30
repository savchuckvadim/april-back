import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { PortalWorkingHoursService } from '../../shared/working-hours/portal-working-hours.service';
import type { VoximplantCallRow } from '../services/voximplant-calls.service';
import {
    lastCallStartMs,
    portalDayKey,
    silenceMessage,
    silenceSinceLabel,
    silenceWorkingHours,
    silentSince,
} from './call-silence-alert.util';

/** Сколько живёт отметка «сегодня уже сообщали»: сутки с запасом на сдвиги часов. */
const ALERT_DAY_TTL_SEC = 26 * 3600;

const alertKey = (domain: string, day: string): string =>
    `call-scan:silence-alert:${domain.toLowerCase()}:${day}`;

export interface SilenceCheckInput {
    domain: string;
    /** Звонки выбранных сотрудников, которые скан получил (по всему окну). */
    rows: readonly VoximplantCallRow[];
    /** Начало окна скана, ISO. */
    windowStartIso: string;
    /** Порог тишины, рабочих часов; 0 — тревога выключена. */
    hours: number;
    /** Выборка неполная (упёрлись в лимит строк) — последнего звонка не знаем. */
    truncated: boolean;
}

/**
 * Тревога «несколько часов нет новых звонков» (30.11.2026): если в рабочее
 * время портала (будни 10:00–18:00 по его календарю и поясу) у выбранных
 * сотрудников нет звонков дольше порога — одно сообщение в Telegram на
 * портал в сутки. Считает по звонкам, которые скан и так получил, новых
 * запросов к телефонии нет (график портала читается из кэша). Ночью и в
 * выходные — тишина. Любой сбой — предупреждение в журнал, скан не страдает.
 */
@Injectable()
export class CallSilenceAlertService {
    private readonly logger = new Logger(CallSilenceAlertService.name);

    constructor(
        private readonly workingHours: PortalWorkingHoursService,
        private readonly redisService: RedisService,
    ) {}

    /** true — сообщение отправлено в этом вызове. */
    async check(
        input: SilenceCheckInput,
        now: Date = new Date(),
    ): Promise<boolean> {
        if (input.hours <= 0 || input.truncated) return false;
        try {
            const { hours, timezone } = await this.workingHours.resolve(
                input.domain,
            );
            const since = silentSince({
                lastCallMs: lastCallStartMs(input.rows),
                windowStartMs: Date.parse(input.windowStartIso),
                hours: input.hours,
                now,
                working: silenceWorkingHours(hours),
                timezone,
            });
            if (since === null) return false;
            const first = await this.redisService
                .getClient()
                .set(
                    alertKey(input.domain, portalDayKey(now, timezone)),
                    '1',
                    'EX',
                    ALERT_DAY_TTL_SEC,
                    'NX',
                );
            if (first === null) return false;
            this.logger.warn(
                silenceMessage(
                    input.domain,
                    silenceSinceLabel(since, now, timezone),
                ),
                { telegram: true, domain: input.domain },
            );
            return true;
        } catch (error) {
            this.logger.warn(
                `Проверка «звонков нет» (${input.domain}) не выполнена: ${(error as Error).message}`,
            );
            return false;
        }
    }
}
