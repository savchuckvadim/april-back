import type { Logger } from '@nestjs/common';
import { buildReportUsersKey, type KpiTasksBitrix } from '../../report';
import type { KpiTaskStoreRunPort } from '../../task-store/source';
import {
    buildDigestOverdueKey,
    buildDigestOverdueRosterKey,
} from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_CACHE_GROUPS,
    KPI_DIGEST_SOURCES,
    KPI_DIGEST_OVERDUE_TTL_SECONDS,
} from '../constants/digest.const';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    runDigestDirectly,
    runDigestPart,
    type DigestExclusive,
} from '../lib/digest-exclusive.util';
import { isBuiltBefore } from '../lib/digest-built-at.util';
import { DigestOverdueCounter } from './digest-overdue.counter';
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
 * Хранилище задач (режим портала, `taskStore`): число — группировкой строк
 * базы (не закрыта, срок раньше «сейчас», ответственные выборки), `shadow`
 * — оба со сверкой. НЕ Injectable: инстанс Битрикса — параметр
 * конструктора.
 */
export class DigestOverdueTasksLoader {
    /** Откуда взят последний снимок (строка «[digest]»); не считался — null. */
    source: string | null = null;

    constructor(
        private readonly bitrix: KpiTasksBitrix,
        /** Портал читается только когда снимок действительно собирается. */
        private readonly portalOf: () => DigestOverduePortal,
        private readonly partitions: DigestPartitionCacheService,
        private readonly logger: Logger,
        private readonly exclusive: DigestExclusive = runDigestDirectly,
        /** Счёт хранилища задач (режим портала); нет — только Битрикс. */
        private readonly taskStore?: KpiTaskStoreRunPort,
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
            const target = { ...portal, taskGroupId: groupId };
            const fromRoster = force
                ? null
                : await this.fromRoster(target, userIds, now);
            return fromRoster ?? (await this.load(target, userIds, now, force));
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

    /**
     * Выборка человека из снимка по ростеру (его собирает фон): сотрудники
     * снимка берутся из него, без запроса к Битриксу; кого в снимке нет
     * (ответственный дня вне отделов продаж) — маленькая своя выборка. Нет
     * снимка (фон выключен, истёк) — null: считаем как раньше.
     */
    private async fromRoster(
        portal: DigestOverduePortal & { taskGroupId: number },
        userIds: readonly number[],
        now: Date,
    ): Promise<DigestOverdueSnapshot | null> {
        const roster = await this.partitions
            .get<DigestOverdueSnapshot>(
                portal.domain,
                buildDigestOverdueRosterKey(),
            )
            .catch(() => null);
        if (!roster?.covered) return null;
        this.source = KPI_DIGEST_SOURCES.cache;
        const covered = new Set(roster.covered);
        const byUser: Record<string, number> = {};
        for (const id of userIds) {
            const count = covered.has(id) ? roster.byUser[String(id)] : 0;
            if (count) byUser[String(id)] = count;
        }
        const rest = userIds.filter(id => !covered.has(id));
        if (rest.length) {
            Object.assign(
                byUser,
                (await this.load(portal, rest, now, false)).byUser,
            );
        }
        return { byUser, builtAt: roster.builtAt };
    }

    /**
     * Фон: снимок «просрочено сейчас» по всему ростеру отделов продаж.
     * Снимок моложе порога свежести (собран только что соседним расчётом)
     * не пересобирается. Под замком «уже считается», как остальные части.
     * Fail-open: сбой — предупреждение и null (у людей остаётся свой расчёт).
     */
    async refreshRoster(
        portal: DigestOverduePortal,
        roster: readonly number[],
        options: { now: Date; freshSince: number; ttlSeconds: number },
        warnings: string[],
    ): Promise<DigestOverdueSnapshot | null> {
        if (portal.taskGroupId === undefined) {
            this.logger.warn(
                `[${portal.domain}] просрочки по ростеру: группа задач обзвона у портала не задана — не считаются`,
            );
            return null;
        }
        const target = { ...portal, taskGroupId: portal.taskGroupId };
        const key = buildDigestOverdueRosterKey();
        const cachedOf = async () => {
            const hit = await this.partitions.get<DigestOverdueSnapshot>(
                portal.domain,
                key,
            );
            const fresh =
                hit && !isBuiltBefore(hit.builtAt, options.freshSince)
                    ? hit
                    : null;
            if (fresh) this.source = KPI_DIGEST_SOURCES.cache;
            return fresh;
        };
        try {
            const fresh = await cachedOf();
            if (fresh) return fresh;
            return await runDigestPart(
                this.exclusive,
                key,
                false,
                cachedOf,
                async () => {
                    const snapshot = {
                        ...(await this.read(target, roster, options.now)),
                        covered: [...roster],
                    };
                    await this.partitions.set(
                        portal.domain,
                        key,
                        snapshot,
                        options.ttlSeconds,
                        KPI_DIGEST_CACHE_GROUPS.OVERDUE,
                    );
                    return snapshot;
                },
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[${portal.domain}] просрочки по ростеру: ${message}`,
            );
            warnings.push(
                `Просроченные задачи по ростеру недоступны: ${message}`,
            );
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
        if (hit) {
            this.source ??= KPI_DIGEST_SOURCES.cache;
            return hit;
        }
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

    /** Снимок: число открытых задач со сроком раньше «сейчас» по сотрудникам. */
    private async read(
        portal: DigestOverduePortal & { taskGroupId: number },
        userIds: readonly number[],
        now: Date,
    ): Promise<DigestOverdueSnapshot> {
        const byUser: Record<string, number> = {};
        if (!userIds.length) {
            return { byUser, builtAt: now.toISOString() };
        }
        const { value, source } = await new DigestOverdueCounter(
            this.bitrix,
            this.taskStore,
        ).count(portal, userIds, now);
        this.source = source;
        for (const [userId, count] of value) {
            if (count > 0) byUser[userId] = count;
        }
        return { byUser, builtAt: now.toISOString() };
    }
}
