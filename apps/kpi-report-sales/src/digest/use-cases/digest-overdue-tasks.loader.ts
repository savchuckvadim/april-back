import type { Logger } from '@nestjs/common';
import {
    buildReportUsersKey,
    KpiTasksCounter,
    type KpiTasksBitrix,
} from '../../report';
import { buildDigestOverdueKey } from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_CACHE_GROUPS,
    KPI_DIGEST_OVERDUE_BATCH_CONTEXT,
    KPI_DIGEST_OVERDUE_TTL_SECONDS,
} from '../constants/digest.const';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    runDigestDirectly,
    runDigestPart,
    type DigestExclusive,
} from '../lib/digest-exclusive.util';
import type { DigestOverdueSnapshot } from '../types/digest-partition.type';
import {
    toIsoDateOf,
    type IsoDate,
} from '../../shared/lib/month-segments.util';

/**
 * Портал снимка: домен и группа задач обзвона (не задана у портала явно —
 * undefined). Пояс не нужен: число считает Битрикс по фильтру.
 */
export interface DigestOverduePortal {
    domain: string;
    taskGroupId: number | undefined;
}

/**
 * «Просрочено» дайджеста — снимок на момент запроса: открытые задачи группы
 * обзвона портала (не «ждёт контроля» и не «завершена») со сроком раньше
 * «сейчас», по ответственным. Число — total одной команды на сотрудника
 * (`KpiTasksCounter`, пачки по 50 последовательно): до 18.12 задачи
 * выкачивались постранично (на Воронеже 3 отдела — 70 с и предохранитель
 * 2000 задач, число занижалось), теперь ~2 с. Снимок не зависит от дня, поэтому
 * лежит вне партиций дня: свой ключ по составу сотрудников и короткий TTL —
 * повторные запросы в пределах TTL Битрикс не дёргают, forceRefresh —
 * перечитывает. Сборка — под замком «уже считается» по ключу снимка
 * (`exclusive`): одновременный расчёт с тем же составом ждёт соседа и берёт
 * снимок из кэша, с другим составом — читает свой; «Пересчитать» не ждёт.
 * НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class DigestOverdueTasksLoader {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        /** Портал читается только когда снимок действительно собирается. */
        private readonly portalOf: () => DigestOverduePortal,
        private readonly partitions: DigestPartitionCacheService,
        private readonly logger: Logger,
        private readonly exclusive: DigestExclusive = runDigestDirectly,
    ) {}

    /**
     * Снимок для дайджеста дня: только у сегодняшнего дня (у прошедших
     * «сейчас» вводило бы в заблуждение) — иначе null и ни одного запроса.
     * Fail-open: задачи недоступны — предупреждение и null (нули). Группа
     * обзвона у портала не задана — в Битрикс не ходим: warn в лог и null.
     */
    async loadForDay(
        date: IsoDate,
        userIds: readonly number[],
        { now, force }: { now: Date; force: boolean },
        warnings: string[],
    ): Promise<DigestOverdueSnapshot | null> {
        if (date !== toIsoDateOf(now)) return null;
        const portal = this.portalOf();
        const groupId = portal.taskGroupId;
        if (groupId === undefined) {
            this.logger.warn(
                `[${portal.domain}] просрочки по задачам: группа задач обзвона у портала не задана — 0`,
            );
            return null;
        }
        try {
            return await this.load(
                { ...portal, taskGroupId: groupId },
                userIds,
                now,
                force,
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[${portal.domain}] просрочки по задачам: ${message}`,
            );
            warnings.push(`Просроченные задачи недоступны: ${message}`);
            return null;
        }
    }

    /** userId → число просроченных открытых задач (нет — 0, в карте нет). */
    async load(
        portal: DigestOverduePortal & { taskGroupId: number },
        userIds: readonly number[],
        now: Date,
        force: boolean,
    ): Promise<DigestOverdueSnapshot> {
        const key = buildDigestOverdueKey(
            toIsoDateOf(now),
            buildReportUsersKey(userIds),
        );
        const cachedOf = () =>
            force
                ? Promise.resolve(null)
                : this.partitions.get<DigestOverdueSnapshot>(
                      portal.domain,
                      key,
                  );
        const hit = await cachedOf();
        if (hit) return hit;
        return runDigestPart(this.exclusive, key, force, cachedOf, async () => {
            const snapshot = await this.read(portal, userIds, now);
            await this.partitions.set(
                portal.domain,
                key,
                snapshot,
                KPI_DIGEST_OVERDUE_TTL_SECONDS,
                KPI_DIGEST_CACHE_GROUPS.OVERDUE,
            );
            return snapshot;
        });
    }

    /**
     * Число открытых задач со сроком раньше «сейчас» — total команды на
     * сотрудника (`KpiTasksCounter`), без выкачки самих задач.
     */
    private async read(
        portal: DigestOverduePortal & { taskGroupId: number },
        userIds: readonly number[],
        now: Date,
    ): Promise<DigestOverdueSnapshot> {
        const byUser: Record<string, number> = {};
        if (!userIds.length) {
            return { byUser, builtAt: now.toISOString() };
        }
        const counts = await new KpiTasksCounter(this.bitrix).count(
            {
                domain: portal.domain,
                departament: userIds.map(id => ({
                    ID: String(id),
                    NAME: '',
                    LAST_NAME: '',
                })),
                groupId: portal.taskGroupId,
                deadlineTo: now.toISOString(),
                openOnly: true,
            },
            KPI_DIGEST_OVERDUE_BATCH_CONTEXT,
        );
        for (const [userId, count] of counts) {
            if (count > 0) byUser[userId] = count;
        }
        return { byUser, builtAt: now.toISOString() };
    }
}
