import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_TASK_STORE_REFRESH,
    KpiTaskStoreSource,
} from '../../task-store/source';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildDigestTasksKey } from '../cache/digest-cache-key.util';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    digestTaskTitleFallback,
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
import type { DigestTaskText } from '../lib/digest-task-candidate.mapper';
import { DigestTaskTextsReader } from '../use-cases/digest-task-texts.reader';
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
 * обзвона портала, иначе 400; задачи — из базы по режиму портала).
 * Партиция из базы задач — без названий и привязок CRM: они дочитываются
 * только для строк своей страницы (`DigestTaskTextsReader`, кэш на сутки);
 * Битрикс не отдал или недоступен — «Задача №…» без привязок, список не
 * падает.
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
        private readonly taskStore: KpiTaskStoreSource,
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
        const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
        const texts = partition.textless
            ? await this.texts(query.domain, pageRows)
            : null;
        return {
            rows: pageRows.map(row =>
                digestTaskRowDto(
                    texts ? withText(row, texts) : row,
                    query.domain,
                ),
            ),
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
            undefined,
            this.taskStore.begin({
                domain: query.domain,
                groupId: taskGroupId,
                refresh: KPI_TASK_STORE_REFRESH.auto,
                now,
            }),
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

    /**
     * Названия и привязки CRM строк страницы (партиция из базы). Сбой
     * Битрикса — предупреждение и пустая карта: строки получат «Задача №…».
     */
    private async texts(
        domain: string,
        rows: readonly DigestTaskRow[],
    ): Promise<Map<number, DigestTaskText>> {
        if (!rows.length) return new Map();
        try {
            const { bitrix } = await this.pbx.init(domain);
            return await new DigestTaskTextsReader(
                bitrix,
                this.partitions,
                domain,
                this.logger,
            ).read(rows.map(row => row.id));
        } catch (error) {
            this.logger.warn(
                `[${domain}] названия задач за числом не дочитаны: ${(error as Error).message}`,
            );
            return new Map();
        }
    }
}

/** Строка партиции из базы + название и привязки (нет — «Задача №…»). */
function withText(
    row: DigestTaskRow,
    texts: ReadonlyMap<number, DigestTaskText>,
): DigestTaskRow {
    const text = texts.get(row.id);
    return {
        ...row,
        title: text?.title || digestTaskTitleFallback(row.id),
        crm: text ? [...text.crm] : [],
    };
}
