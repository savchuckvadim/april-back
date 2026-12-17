import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PrismaService } from '@/core/prisma/prisma.service';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import { PLAN_COMMON_NORM_STALE_MESSAGE } from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import type { PlanNormChange } from '../domain/plan-norm-common-apply.util';
import { present, toNormRecord } from './plan-days.mapper';
import { createNormVersionsIn } from './plan-norm-versions.tx';

/** Итог изменения норм: созданные (в порядке черновиков) и удалённые. */
export interface PlanNormChangeResult {
    created: PlanNormRecord[];
    deleted: PlanNormRecord[];
}

/**
 * Защита от параллельной записи держится на gap-блокировках `FOR UPDATE`
 * — они есть только при REPEATABLE READ (на READ COMMITTED вставка нормы
 * того же показателя проскочила бы), поэтому уровень задан явно, а не
 * берётся из настроек базы.
 */
export const PLAN_NORM_CHANGE_TX_OPTIONS = Object.freeze({
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
});

/**
 * Коды Prisma, после которых транзакция откатилась из-за чужой записи
 * тех же норм: P2034 — конфликт записи или взаимная блокировка, P2028 —
 * истёк срок транзакции (ждала блокировку строк показателя). Ответ — 409
 * «нормы изменились», без повтора: человек откроет предпросмотр заново.
 */
export const PLAN_NORM_CHANGE_CONFLICT_CODES: readonly string[] = [
    'P2034',
    'P2028',
];

const isChangeConflict = (error: unknown): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    PLAN_NORM_CHANGE_CONFLICT_CODES.includes(error.code);

/**
 * Изменение норм показателя по нормам, прочитанным в той же транзакции,
 * что запись (одна норма для всех): решение «что создать и что удалить»
 * принимается по тому, что лежит в базе в момент записи, а не по
 * предпросмотру минутной давности. Только Prisma.
 */
@Injectable()
export class PlanNormChangeRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Одной транзакцией (REPEATABLE READ): строки показателя портала
     * блокируются (`SELECT … FOR UPDATE` — параллельная запись нормы того
     * же показателя ждёт конца транзакции и не проскочит между сверкой и
     * записью), читаются все версии портала, `change` решает, что создать
     * и что удалить (бросил — откат, ничего не записано), затем удаление и
     * вставка. Удалилось меньше, чем просили, взаимная блокировка или
     * истёк срок транзакции — 409 «нормы изменились», ничего не записано.
     */
    async changeNorms(
        portalId: bigint,
        code: PlanIndicatorCode,
        change: (norms: readonly PlanNormRecord[]) => PlanNormChange,
        now: Date,
    ): Promise<PlanNormChangeResult> {
        try {
            return await this.prisma.$transaction(
                tx => this.write(tx, portalId, code, change, now),
                PLAN_NORM_CHANGE_TX_OPTIONS,
            );
        } catch (error) {
            if (isChangeConflict(error)) {
                throw new ConflictException(PLAN_COMMON_NORM_STALE_MESSAGE);
            }
            throw error;
        }
    }

    private async write(
        tx: Prisma.TransactionClient,
        portalId: bigint,
        code: PlanIndicatorCode,
        change: (norms: readonly PlanNormRecord[]) => PlanNormChange,
        now: Date,
    ): Promise<PlanNormChangeResult> {
        await tx.$queryRaw`SELECT id FROM kpi_plan_norms WHERE portal_id = ${portalId} AND indicator_code = ${code} FOR UPDATE`;
        const rows = await tx.kpiPlanNorm.findMany({ where: { portalId } });
        const norms = present(rows.map(toNormRecord));
        const { drafts, deleteIds } = change(norms);
        const removing = new Set(deleteIds);
        const deleted = norms.filter(norm => removing.has(norm.id));
        if (removing.size) {
            const { count } = await tx.kpiPlanNorm.deleteMany({
                where: { portalId, id: { in: [...removing] } },
            });
            if (count !== removing.size) {
                throw new ConflictException(PLAN_COMMON_NORM_STALE_MESSAGE);
            }
        }
        const created = await createNormVersionsIn(tx, portalId, drafts, now);
        return { created, deleted };
    }
}
