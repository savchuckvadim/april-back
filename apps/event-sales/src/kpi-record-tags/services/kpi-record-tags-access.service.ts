import { Injectable, Logger } from '@nestjs/common';
import {
    BxDepartmentStructureService,
    BxSuperUserService,
} from '@lib/bx-department';
import type { BxDepartmentStructureResponseDto } from '@lib/bx-department/dto/bx-department-structure.dto';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { nameFromStructure } from '../../event-report/services/acting-manager/event-report-acting-manager.service';
import {
    kpiRecordTagsAccess,
    type KpiRecordTagsAccess,
} from '../lib/kpi-record-tags-access.rule';

/** Вход проверки: кто правит и чью запись. */
export interface KpiRecordTagsAccessInput {
    readonly domain: string;
    readonly requesterId: number;
    readonly responsibleId: number | null;
    readonly createdAt: Date | null;
}

/** Решение и имя правящего (для журнала; не прочиталось — null). */
export type KpiRecordTagsAccessDecision = KpiRecordTagsAccess & {
    readonly requesterName: string | null;
};

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Права на «Изменить признаки»: факты собираются здесь (суперпользователь
 * вендора, структура отдела продаж), решение — чистая
 * {@link kpiRecordTagsAccess}. Сбой чтения не превращается в «нельзя» —
 * правило само решит, хватает ли прочитанного. Без bitrix-состояния.
 */
@Injectable()
export class KpiRecordTagsAccessService {
    private readonly logger = new Logger(KpiRecordTagsAccessService.name);

    constructor(
        private readonly superUsers: BxSuperUserService,
        private readonly structure: BxDepartmentStructureService,
    ) {}

    async check(
        input: KpiRecordTagsAccessInput,
        now: Date = new Date(),
    ): Promise<KpiRecordTagsAccessDecision> {
        const isSuperUser = await this.readSuperUser(input);
        const structure =
            isSuperUser === true ? null : await this.readStructure(input);
        const decision = kpiRecordTagsAccess({
            requesterId: input.requesterId,
            responsibleId: input.responsibleId,
            createdAt: input.createdAt,
            now,
            isSuperUser:
                isSuperUser ?? structure?.currentUser.isSuperUser ?? null,
            head: structure
                ? {
                      headOf: structure.currentUser.headOf,
                      subordinateIds: structure.currentUser.subordinateIds,
                  }
                : null,
        });
        const name = structure
            ? nameFromStructure(structure, input.requesterId)
            : '';
        return { ...decision, requesterName: name || null };
    }

    private async readSuperUser(
        input: KpiRecordTagsAccessInput,
    ): Promise<boolean | null> {
        try {
            return await this.superUsers.isSuperUser(
                input.domain,
                input.requesterId,
            );
        } catch (error) {
            this.logger.warn(
                `[${input.domain}] суперпользователь ${input.requesterId} не ` +
                    `проверен: ${messageOf(error)}`,
            );
            return null;
        }
    }

    private async readStructure(
        input: KpiRecordTagsAccessInput,
    ): Promise<BxDepartmentStructureResponseDto | null> {
        try {
            return await this.structure.getStructure(
                input.domain,
                EDepartamentGroup.sales,
                input.requesterId,
            );
        } catch (error) {
            this.logger.warn(
                `[${input.domain}] структура отдела для ${input.requesterId} ` +
                    `не прочитана: ${messageOf(error)}`,
            );
            return null;
        }
    }
}
