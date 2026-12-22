import type { Logger } from '@nestjs/common';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_LOG_TAG } from '../constants/digest.const';
import { digestPortalUserIds } from '../lib/digest-assemble.util';
import { digestCopyInfo } from '../lib/digest-copy.util';
import { emptyDigestTasksStats, stopwatch } from '../lib/digest-timings.util';
import type { DigestOverdueSnapshot } from '../types/digest-partition.type';
import type { DigestTasksDay } from '../types/digest-tasks.type';
import {
    DigestDayPartitionsLoader,
    type DigestDayPartitions,
    type DigestDayPartitionsContext,
} from './digest-day-partitions.loader';
import {
    DigestTasksSection,
    type DigestTasksSectionContext,
} from './digest-tasks.section';

/** Что обновляет фон: день портала, момент, порог свежести, ростер. */
export interface DigestTodayRefreshOptions {
    /** Сегодняшний день портала. */
    date: IsoDate;
    now: Date;
    /**
     * Части, собранные позже этого момента (мс), не пересобираются — их только
     * что принёс соседний расчёт.
     */
    freshSince: number;
    /** Сотрудники отделов продаж портала (Bitrix ID) — для снимка «просрочено». */
    roster: readonly number[];
    /** TTL снимка «просрочено» по ростеру. */
    overdueTtlSeconds: number;
}

/** Итог обновления (для журнала и тестов). */
export interface DigestTodayRefreshResult {
    parts: DigestDayPartitions;
    tasks: DigestTasksDay | null;
    overdue: DigestOverdueSnapshot | null;
    warnings: string[];
    totalMs: number;
}

/**
 * Фоновое обновление готовой копии сегодняшнего дайджеста портала (решение
 * владельца 22.12.2026): общие части дня (записи, план на начало дня,
 * звонки, презентации), задачи дня по ответственным плана и записей и снимок
 * «просрочено сейчас» по ростеру отделов продаж. Те же загрузчики и замки
 * «уже считается», что у открытия человеком: открытие во время обновления
 * берёт прежнюю копию либо ждёт часть, которую собирает фон. Части моложе
 * порога свежести не пересобираются. Всё строго по очереди — к одному
 * Битриксу параллельных запросов нет. НЕ Injectable: инстанс Битрикса — в
 * контекстах.
 */
export class DigestTodayRefresher {
    constructor(
        private readonly dayContext: DigestDayPartitionsContext,
        private readonly sectionContext: DigestTasksSectionContext,
        private readonly logger: Logger,
    ) {}

    async run(
        options: DigestTodayRefreshOptions,
    ): Promise<DigestTodayRefreshResult> {
        const { date, now, freshSince } = options;
        const totalMs = stopwatch();
        const warnings: string[] = [];
        const timing = { now, force: false, freshSince };

        const parts = await new DigestDayPartitionsLoader(this.dayContext).load(
            date,
            timing,
            warnings,
        );

        const section = new DigestTasksSection(this.sectionContext);
        // Ответственные дня + весь ростер отделов продаж: открытие человеком
        // берёт задачи выборки (отдел) ∪ ответственных; сотрудник без событий
        // и плана (отпуск) иначе застыл бы на первом открытии до полуночи и
        // тянул бы за собой «Данные на…».
        const userIds = [
            ...new Set([
                ...digestPortalUserIds(parts.day, parts.planned).map(Number),
                ...options.roster,
            ]),
        ].filter(id => Number.isFinite(id) && id > 0);
        const tasksStats = emptyDigestTasksStats();
        const { tasks } = await section.loadTasks(
            date,
            userIds,
            { ...timing, keepToday: true },
            warnings,
            tasksStats,
        );
        // Ростер не прочитан (сбой структуры) — снимок «просрочено» пропускаем.
        const overdue = options.roster.length
            ? await section.refreshOverdueRoster(
                  options.roster,
                  {
                      now,
                      freshSince,
                      ttlSeconds: options.overdueTtlSeconds,
                  },
                  warnings,
              )
            : null;

        const result = {
            parts,
            tasks,
            overdue,
            warnings,
            totalMs: totalMs(),
        };
        this.logger.log(this.line(date, options, result));
        return result;
    }

    /** Строка журнала «[digest]»: сколько частей уже было свежими. */
    private line(
        date: IsoDate,
        options: DigestTodayRefreshOptions,
        result: DigestTodayRefreshResult,
    ): string {
        const copy = digestCopyInfo({
            parts: result.parts,
            tasks: result.tasks,
            startedAt: options.now.getTime(),
            nowMs: Date.now(),
        });
        return (
            `${KPI_DIGEST_LOG_TAG} ${this.dayContext.domain} ${date}: ` +
            `фоновое обновление готовой копии за ${result.totalMs} мс, ` +
            `частей из кэша ${copy.fromCache} из ${copy.parts}, ` +
            `ответственных в задачах ${Object.keys(result.tasks?.byUser ?? {}).length}, ` +
            `просрочки по ростеру: ${result.overdue ? `${options.roster.length} сотр.` : 'нет'}` +
            (result.warnings.length
                ? `, предупреждений ${result.warnings.length}`
                : '')
        );
    }
}
