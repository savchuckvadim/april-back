import {
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import {
    PLAN_INDICATORS,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_DAYS_DISABLED_MESSAGE,
    type PlanDayShare,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
} from '../domain/plan-days.types';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanLegacyImportService } from './plan-legacy-import.service';
import {
    PlanMirrorService,
    type PlanMirrorTarget,
} from './plan-mirror.service';
import { PlanPeriodService } from './plan-period.service';

/** Кто правит (Bitrix ID; аудит created_by / updated_by). */
interface EditorRef {
    editorUserId: number | null;
}

export interface PlanNormAddInput extends EditorRef {
    userId: number | null;
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
}

export interface PlanDaySaveInput extends EditorRef {
    userId: number;
    day: string;
    share: PlanDayShare;
    reason: string | null;
    comment: string | null;
}

export interface PlanOverrideSaveInput extends EditorRef {
    userId: number;
    day: string;
    code: PlanIndicatorCode;
    value: number;
    comment: string | null;
}

/** Итог правки: запись и сколько сотрудникам записано зеркало в поля. */
export interface PlanEditResult<T> {
    record: T;
    mirroredUsers: number;
}

/** Показатели, чей план зависит от доли дня (зеркало после отметки дня). */
const SHARE_DEPENDENT_CODES: readonly PlanIndicatorCode[] =
    PLAN_INDICATORS.filter(
        indicator => indicator.absenceIndependent !== true,
    ).map(indicator => indicator.code);

/**
 * Правки планов по дням: версии норм, день сотрудника, правка числа на
 * дату. Каждая правка: настройка включена (иначе 409 «выключено») →
 * разовый перенос полей (если ещё не было) → запись в базу → сброс кэша
 * расчёта → зеркало в поля пользователя, если правка задевает текущий
 * месяц (ошибка зеркала правку не отменяет). Прошлое не замораживается:
 * прошлый день правится обычной записью с updated_by / updated_at; у
 * норм удаляется только будущая версия (действующую меняет новая).
 */
@Injectable()
export class PlanDaysEditService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly legacyImport: PlanLegacyImportService,
        private readonly mirrors: PlanMirrorService,
    ) {}

    async addNorm(
        domain: string,
        input: PlanNormAddInput,
    ): Promise<PlanEditResult<PlanNormRecord>> {
        const portalId = await this.prepare(domain, input.editorUserId);
        const record = await this.repository.createNorm(
            portalId,
            {
                userId: input.userId,
                code: input.code,
                unit: input.unit,
                value: input.value,
                validFrom: input.validFrom,
                createdBy: input.editorUserId,
            },
            new Date(),
        );
        return this.finish(domain, record, record.validFrom, record);
    }

    /** Удалить версию нормы — только будущую (ещё не действует). */
    async deleteNorm(
        domain: string,
        id: string,
        editorUserId: number | null,
    ): Promise<PlanEditResult<PlanNormRecord>> {
        const portalId = await this.prepare(domain, editorUserId);
        const norm = await this.repository.findNorm(portalId, id);
        if (!norm) {
            throw new NotFoundException(`Версия нормы ${id} не найдена`);
        }
        const today = this.periods.today(domain);
        if (norm.validFrom <= today) {
            throw new ConflictException(
                `Версия нормы действует с ${norm.validFrom} — удалить можно ` +
                    'только будущую. Чтобы изменить план, добавьте новую ' +
                    'версию с нужной даты.',
            );
        }
        await this.repository.deleteNorm(portalId, id);
        return this.finish(domain, norm, norm.validFrom, norm);
    }

    async saveDay(
        domain: string,
        input: PlanDaySaveInput,
    ): Promise<PlanEditResult<PlanDayRecord>> {
        const portalId = await this.prepare(domain, input.editorUserId);
        const record = await this.repository.upsertDay(
            portalId,
            {
                userId: input.userId,
                day: input.day,
                share: input.share,
                reason: input.reason,
                comment: input.comment,
                updatedBy: input.editorUserId,
            },
            new Date(),
        );
        return this.finishDay(
            domain,
            record,
            input.userId,
            input.day,
            SHARE_DEPENDENT_CODES,
        );
    }

    async saveOverride(
        domain: string,
        input: PlanOverrideSaveInput,
    ): Promise<PlanEditResult<PlanOverrideRecord>> {
        const portalId = await this.prepare(domain, input.editorUserId);
        const record = await this.repository.upsertOverride(
            portalId,
            {
                userId: input.userId,
                day: input.day,
                code: input.code,
                value: input.value,
                comment: input.comment,
                updatedBy: input.editorUserId,
            },
            new Date(),
        );
        return this.finishDay(domain, record, input.userId, input.day, [
            input.code,
        ]);
    }

    /** Снять правку; возвращает, была ли она. */
    async deleteOverride(
        domain: string,
        input: EditorRef & {
            userId: number;
            day: string;
            code: PlanIndicatorCode;
        },
    ): Promise<PlanEditResult<boolean>> {
        const portalId = await this.prepare(domain, input.editorUserId);
        const removed = await this.repository.deleteOverride(
            portalId,
            input.userId,
            input.day,
            input.code,
        );
        return this.finishDay(domain, removed, input.userId, input.day, [
            input.code,
        ]);
    }

    /** Настройка включена, портал есть, перенос полей сделан. */
    private async prepare(
        domain: string,
        editorUserId: number | null,
    ): Promise<bigint> {
        if (!(await this.periods.enabled(domain))) {
            throw new ConflictException(PLAN_DAYS_DISABLED_MESSAGE);
        }
        const portalId = await this.repository.requirePortalId(domain);
        await this.legacyImport.ensureImported(domain, portalId, editorUserId);
        return portalId;
    }

    /** Сброс кэша и зеркало нормы (с даты начала не позже конца месяца). */
    private async finish<T>(
        domain: string,
        record: T,
        validFrom: string,
        norm: Pick<PlanNormRecord, 'userId' | 'code'>,
    ): Promise<PlanEditResult<T>> {
        await this.cache.invalidate(domain);
        const month = this.mirrors.currentMonth(domain);
        if (validFrom > month.to) return { record, mirroredUsers: 0 };
        const target: PlanMirrorTarget =
            norm.userId === null
                ? { roster: true }
                : { userIds: [norm.userId] };
        const mirroredUsers = await this.mirrors.mirror(domain, target, [
            norm.code,
        ]);
        return { record, mirroredUsers };
    }

    /** Сброс кэша и зеркало сотрудника, если день — в текущем месяце. */
    private async finishDay<T>(
        domain: string,
        record: T,
        userId: number,
        day: string,
        codes: readonly PlanIndicatorCode[],
    ): Promise<PlanEditResult<T>> {
        await this.cache.invalidate(domain);
        const month = this.mirrors.currentMonth(domain);
        if (day < month.from || day > month.to) {
            return { record, mirroredUsers: 0 };
        }
        const mirroredUsers = await this.mirrors.mirror(
            domain,
            { userIds: [userId] },
            codes,
        );
        return { record, mirroredUsers };
    }
}
