import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildDigestTasksKey } from '../cache/digest-cache-key.util';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    digestTaskUrl,
    KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT,
    KPI_DIGEST_TASKS_PAGE_SIZE_MAX,
    type KpiDigestTaskMetric,
    type KpiDigestTaskPart,
} from '../constants/digest-tasks.const';
import type { KpiDigestTaskRowDto } from '../dto/digest-task-row.dto';
import type { KpiDigestTasksListResponseDto } from '../dto/digest-tasks-list.dto';
import {
    isDigestTaskPartOf,
    selectDigestTaskRows,
} from '../lib/digest-tasks-counters.util';
import type {
    DigestTaskRow,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';
import { DigestTasksLoader } from '../use-cases/digest-tasks.loader';
import { DigestTasksSettingsReader } from './digest-tasks-settings.reader';

/** Что показать: сотрудник, день, колонка, разбивка и страница. */
export interface DigestTasksListQuery {
    domain: string;
    date: IsoDate;
    userId: number;
    metric: KpiDigestTaskMetric;
    part?: KpiDigestTaskPart;
    page?: number;
    pageSize?: number;
}

/** Строка партиции → строка ответа (ссылка на задачу — по домену). */
export function digestTaskRowDto(
    row: DigestTaskRow,
    domain: string,
): KpiDigestTaskRowDto {
    return {
        id: row.id,
        title: row.title,
        url: digestTaskUrl(domain, row.responsibleId, row.id),
        responsibleId: row.responsibleId,
        createdAt: row.createdAt,
        deadlineNow: row.deadlineNow,
        deadlineAtStart: row.deadlineAtStart,
        closedAt: row.closedAt,
        closed: row.closed,
        flags: {
            morning: row.morning,
            morningNight: row.morningNight,
            ever: row.ever,
            movedAway: row.movedAway,
            now: row.now,
            closed: row.closedInDay,
        },
        everKind: row.everKind,
        nowKind: row.nowKind,
        closedKind: row.closedKind,
        crm: [...row.crm],
    };
}

/**
 * Список задач за числом дайджеста: строки партиции задач дня сотрудника
 * по колонке (и разбивке) постранично. Партиция — та же, из которой
 * посчитано число (кэш дайджеста); нет в кэше — собирается тем же
 * загрузчиком и кладётся в кэш (тогда нужны включённая настройка и группа
 * обзвона портала, иначе 400).
 *
 * @Injectable без bitrix-состояния: инстанс берётся `pbx.init(domain)` на
 * вызов и уходит параметром в DigestTasksLoader (CLAUDE.md, race condition).
 */
@Injectable()
export class DigestTasksListService {
    private readonly logger = new Logger(DigestTasksListService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly partitions: DigestPartitionCacheService,
        private readonly settings: DigestTasksSettingsReader,
    ) {}

    async list(
        query: DigestTasksListQuery,
        now: Date = new Date(),
    ): Promise<KpiDigestTasksListResponseDto> {
        if (query.part && !isDigestTaskPartOf(query.metric, query.part)) {
            throw new BadRequestException(
                `Разбивка «${query.part}» не относится к колонке «${query.metric}».`,
            );
        }
        const partition = await this.partition(query, now);
        const rows = selectDigestTaskRows(
            partition.rows,
            query.metric,
            query.part,
        );
        const page = query.page ?? 1;
        const pageSize = Math.min(
            query.pageSize ?? KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT,
            KPI_DIGEST_TASKS_PAGE_SIZE_MAX,
        );
        return {
            rows: rows
                .slice((page - 1) * pageSize, page * pageSize)
                .map(row => digestTaskRowDto(row, query.domain)),
            total: rows.length,
            page,
            pageSize,
            computedAt: partition.computedAt,
            dayStart: partition.dayStart,
            morningKnown: partition.morningKnown,
            truncated: partition.truncated,
        };
    }

    /** Партиция сотрудника из кэша дайджеста либо сборка (write-through). */
    private async partition(
        query: DigestTasksListQuery,
        now: Date,
    ): Promise<DigestTasksUserPartition> {
        const cached = await this.partitions
            .get<DigestTasksUserPartition>(
                query.domain,
                buildDigestTasksKey(query.date, query.userId),
            )
            .catch(() => null);
        if (cached) return cached;

        const settings = await this.settings.read(query.domain);
        if (!settings.enabled) {
            throw new BadRequestException(
                'Задачи Битрикса в дайджесте на портале выключены.',
            );
        }
        const { bitrix, PortalModel } = await this.pbx.init(query.domain);
        const taskGroupId = PortalModel.getConfiguredSalesTaskGroupId();
        if (taskGroupId === undefined) {
            throw new BadRequestException(
                'Группа задач обзвона у портала не задана — задачи дня не считаются.',
            );
        }
        const portal = {
            domain: query.domain,
            timezone: PortalModel.getTimezone(),
            taskGroupId,
        };
        const day = await new DigestTasksLoader(
            bitrix,
            () => portal,
            this.partitions,
            this.logger,
        ).load(portal, query.date, [query.userId], {
            now,
            force: false,
            dayStartHour: settings.dayStartHour,
        });
        const partition = day.byUser[String(query.userId)];
        if (!partition) {
            throw new Error(
                `Задачи сотрудника ${query.userId} за ${query.date} не собрались.`,
            );
        }
        return partition;
    }
}
