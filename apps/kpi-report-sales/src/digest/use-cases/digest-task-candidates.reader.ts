import type { Logger } from '@nestjs/common';
import type { KpiTaskFactRange, KpiTaskFactRow } from '@lib/kpi-task-store';
import {
    KpiTasksReader,
    type KpiTasksBitrix,
    type KpiTasksRange,
} from '../../report';
import {
    compareTaskStoreIds,
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_VALUE_SOURCE,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreValueSource,
} from '../../task-store/source';
import { KPI_DIGEST_TASK_SELECT } from '../constants/digest-tasks.const';
import {
    digestTaskCandidateOf,
    digestTaskCandidateOfFact,
} from '../lib/digest-task-candidate.mapper';
import { isoOf } from '../lib/digest-tasks-bounds.util';
import type {
    DigestTaskCandidate,
    DigestTasksBounds,
} from '../types/digest-tasks.type';
import type { DigestTasksPortal } from './digest-tasks.loader';

/** Кандидаты дня по сотрудникам и откуда они. */
export interface DigestTaskCandidates {
    byUser: Map<number, DigestTaskCandidate[]>;
    /** Сотрудники, у кого выгрузка Битрикса упёрлась в предохранитель. */
    truncatedUserIds: string[];
    /** Кандидаты из базы: названий и привязок CRM нет (дочитывает список). */
    textless: boolean;
    source: KpiTaskStoreValueSource;
}

/**
 * Кандидаты дня (задание 2026-12-12): Q1 — срок в дне, создана до конца дня
 * (любой статус); Q2a — закрыта в дне (любой срок, для «Закрыто»); Q3 —
 * открыта, срок после дня, изменена с начала дня (могла стоять в дне и
 * уехать); Q2b — только у прошедшего дня: закрыта после дня, срок после
 * дня, создана до конца дня. У Q2b в задании «срок ≥ D0»; задачи со сроком
 * в самом дне уже приходят в Q1, поэтому здесь «срок ≥ D1» — тот же набор
 * кандидатов без дублей.
 */
export function digestTaskRanges(bounds: DigestTasksBounds): KpiTasksRange[] {
    const d0 = isoOf(bounds.d0) ?? undefined;
    const d1 = isoOf(bounds.d1) ?? undefined;
    const ranges: KpiTasksRange[] = [
        { deadlineFrom: d0, deadlineTo: d1, createdTo: d1 },
        { closedFrom: d0, closedTo: d1 },
        { openOnly: true, deadlineFrom: d1, changedFrom: d0, createdTo: d1 },
    ];
    if (bounds.now >= bounds.d1) {
        ranges.push({ closedFrom: d1, deadlineFrom: d1, createdTo: d1 });
    }
    return ranges;
}

/**
 * Выборка фильтра Битрикса → та же выборка базы: моменты вместо ISO
 * (у дайджеста границы — ISO-моменты `toISOString`), «только открытые» —
 * как есть.
 */
export function factRangeOf(range: KpiTasksRange): KpiTaskFactRange {
    const at = (iso: string): Date => new Date(iso);
    return {
        ...(range.deadlineFrom ? { deadlineFrom: at(range.deadlineFrom) } : {}),
        ...(range.deadlineTo ? { deadlineTo: at(range.deadlineTo) } : {}),
        ...(range.createdTo ? { createdTo: at(range.createdTo) } : {}),
        ...(range.closedFrom ? { closedFrom: at(range.closedFrom) } : {}),
        ...(range.closedTo ? { closedTo: at(range.closedTo) } : {}),
        ...(range.changedFrom ? { changedFrom: at(range.changedFrom) } : {}),
        ...(range.openOnly ? { openOnly: true } : {}),
    };
}

/** Выборки дня для базы — те же границы, что `digestTaskRanges`. */
export const digestFactRanges = (
    bounds: DigestTasksBounds,
): KpiTaskFactRange[] => digestTaskRanges(bounds).map(factRangeOf);

/** Строки базы → кандидаты по ответственным (тем же правилом, что Битрикс). */
export function candidatesOfFacts(
    userIds: readonly number[],
    rows: readonly KpiTaskFactRow[],
): Map<number, DigestTaskCandidate[]> {
    const byUser = new Map<number, DigestTaskCandidate[]>(
        userIds.map(userId => [userId, []]),
    );
    for (const row of rows) {
        if (row.responsibleId === null) continue;
        byUser.get(row.responsibleId)?.push(digestTaskCandidateOfFact(row));
    }
    return byUser;
}

/** Номера кандидатов по сотрудникам — для сверки состава. */
const idsByUser = (
    byUser: ReadonlyMap<number, readonly DigestTaskCandidate[]>,
): Map<string, number[]> =>
    new Map(
        [...byUser].map(([userId, tasks]) => [
            String(userId),
            tasks.map(task => task.id),
        ]),
    );

/**
 * Кандидаты задач дня: из базы задач (режим портала `on`, база готова) —
 * один запрос с теми же границами, что выборки Битрикса, тем же правилом
 * строки (`digestTaskCandidateOfFact`), без предохранителя страниц; иначе
 * — Битрикс (`KpiTasksReader`, свой select), в `shadow` — оба со сверкой
 * состава по сотрудникам. НЕ Injectable: инстанс Битрикса — параметр.
 */
export class DigestTaskCandidatesReader {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        private readonly logger: Logger,
        private readonly taskStore?: KpiTaskStoreRunPort,
    ) {}

    async read(
        portal: DigestTasksPortal & { taskGroupId: number },
        bounds: DigestTasksBounds,
        userIds: readonly number[],
    ): Promise<DigestTaskCandidates> {
        const fromBitrix = () => this.fromBitrix(portal, bounds, userIds);
        if (!this.taskStore) return fromBitrix();
        const { value } = await this.taskStore.compute(
            KPI_TASK_STORE_CONSUMER.digestTasks,
            {
                period: bounds.date,
                bitrix: fromBitrix,
                store: async reads => ({
                    byUser: candidatesOfFacts(
                        userIds,
                        await reads.rows(userIds, digestFactRanges(bounds)),
                    ),
                    truncatedUserIds: [],
                    textless: true,
                    source: KPI_TASK_STORE_VALUE_SOURCE.store,
                }),
                check: (bitrix, store) =>
                    compareTaskStoreIds(
                        idsByUser(bitrix.byUser),
                        idsByUser(store.byUser),
                        {
                            userIds,
                            skipUserIds: bitrix.truncatedUserIds,
                        },
                    ),
            },
        );
        return value;
    }

    private async fromBitrix(
        portal: DigestTasksPortal & { taskGroupId: number },
        bounds: DigestTasksBounds,
        userIds: readonly number[],
    ): Promise<DigestTaskCandidates> {
        const raw = await new KpiTasksReader(
            this.bitrix,
            portal.timezone,
            this.logger,
        ).loadRaw(
            {
                domain: portal.domain,
                departament: userIds.map(id => ({
                    ID: String(id),
                    NAME: '',
                    LAST_NAME: '',
                })),
                groupId: portal.taskGroupId,
            },
            digestTaskRanges(bounds),
            KPI_DIGEST_TASK_SELECT,
        );
        const byUser = new Map<number, DigestTaskCandidate[]>(
            userIds.map(userId => [
                userId,
                (raw.tasks.get(String(userId)) ?? []).flatMap(row => {
                    const task = digestTaskCandidateOf(
                        row,
                        userId,
                        portal.timezone,
                    );
                    return task ? [task] : [];
                }),
            ]),
        );
        return {
            byUser,
            truncatedUserIds: raw.truncatedUserIds,
            textless: false,
            source: KPI_TASK_STORE_VALUE_SOURCE.bitrix,
        };
    }
}
