import {
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import {
    assertPlanPerimeter,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import {
    PLAN_DAYS_DISABLED_MESSAGE,
    PLAN_NORM_PERIOD_UNIT,
    type PlanDayShare,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import { PLAN_MIRROR_JOB_KIND } from '../constants/plan-mirror.const';
import { planNormPeriodOf } from '../domain/plan-calendar.util';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
} from '../domain/plan-days.types';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import type { PlanNormTargets } from '../domain/plan-norm-targets.util';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanMirrorQueue } from './plan-mirror.queue';
import { PlanPeriodService } from './plan-period.service';

/** Кто правит (Bitrix ID из сессии; аудит created_by / updated_by). */
interface EditorRef {
    editorUserId: number;
}

export interface PlanNormAddInput extends EditorRef {
    /** Кому версии: Bitrix ID сотрудников (каждому своя) или [null] — «для всех». */
    targets: PlanNormTargets;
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

/** Итог правки: запись и поставлено ли зеркало в поля пользователя. */
export interface PlanEditResult<T> {
    record: T;
    mirrorQueued: boolean;
}

/**
 * Правки планов по дням: версии норм, день сотрудника, правка числа на
 * дату. Каждая правка: настройка включена (иначе 409 «выключено») →
 * первый перенос полей и журнал старых сохранений, если нужны → запись в
 * базу → сброс кэша расчёта. Зеркало в поля пишет план текущего периода
 * ТОЛЬКО ПО НОРМАМ — поэтому в очередь его ставит только правка нормы,
 * начинающей действовать не позже конца текущего года (самого длинного
 * периода задания плана); отметки дней и правки числа в поля не утекают.
 * Прошлое не замораживается: прошлый день правится обычной записью с
 * updated_by / updated_at; у норм удаляется только будущая версия
 * (действующую меняет новая). Право на правку проверяет контроллер —
 * после `assertEnabled` (сначала «выключено» 409, потом 403).
 */
@Injectable()
export class PlanDaysEditService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly mirrors: PlanMirrorQueue,
    ) {}

    /**
     * Версия нормы с даты каждому адресату (сотрудники списком, один или
     * «для всех») — одной транзакцией: все или ни одной. Перенос и журнал,
     * сброс кэша и постановка зеркала — один раз на всё добавление, как у
     * одной нормы. Записи — в порядке адресатов.
     */
    async addNorms(
        domain: string,
        input: PlanNormAddInput,
    ): Promise<PlanEditResult<PlanNormRecord[]>> {
        const portalId = await this.prepare(domain);
        return this.createNorms(
            domain,
            portalId,
            input.targets.map(userId => ({
                userId,
                code: input.code,
                unit: input.unit,
                value: input.value,
                validFrom: input.validFrom,
                createdBy: input.editorUserId,
            })),
            input.validFrom,
        );
    }

    /**
     * Правка норм, которую пишет вызывающий (одна норма для всех с
     * исключениями — запись и сверка в своей транзакции): настройка
     * включена, перенос и журнал применены → `write(portalId, now)` (бросила
     * — ничего не записано, кэш и зеркало не трогаются) → сброс кэша и
     * зеркало один раз, как у addNorms. `validFrom` — самая ранняя дата
     * начала затронутых версий (по ней — нужно ли зеркало).
     */
    async editNorms<T>(
        domain: string,
        validFrom: string,
        write: (portalId: bigint, now: Date) => Promise<T>,
    ): Promise<PlanEditResult<T>> {
        const portalId = await this.prepare(domain);
        const record = await write(portalId, new Date());
        const mirrorQueued = await this.finishNorms(domain, validFrom);
        return { record, mirrorQueued };
    }

    /**
     * Удалить версию нормы — только будущую (ещё не действует) и только в
     * периметре того, кто правит (личную — своего сотрудника, «для всех» —
     * при периметре на всех сотрудников продаж; иначе 403).
     */
    async deleteNorm(
        domain: string,
        id: string,
        perimeter: PlanPerimeter,
    ): Promise<PlanEditResult<PlanNormRecord>> {
        const portalId = await this.prepare(domain);
        const norm = await this.repository.findNorm(portalId, id);
        if (!norm) {
            throw new NotFoundException(`Версия нормы ${id} не найдена`);
        }
        assertPlanPerimeter(perimeter, norm.userId);
        const today = this.periods.today(domain);
        if (norm.validFrom <= today) {
            throw new ConflictException(
                `Версия нормы действует с ${norm.validFrom} — удалить можно ` +
                    'только будущую. Чтобы изменить план, добавьте новую ' +
                    'версию с нужной даты.',
            );
        }
        await this.repository.deleteNorm(portalId, id);
        const mirrorQueued = await this.finishNorms(domain, norm.validFrom);
        return { record: norm, mirrorQueued };
    }

    async saveDay(
        domain: string,
        input: PlanDaySaveInput,
    ): Promise<PlanEditResult<PlanDayRecord>> {
        const portalId = await this.prepare(domain);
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
        await this.cache.invalidate(domain);
        return { record, mirrorQueued: false };
    }

    async saveOverride(
        domain: string,
        input: PlanOverrideSaveInput,
    ): Promise<PlanEditResult<PlanOverrideRecord>> {
        const portalId = await this.prepare(domain);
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
        await this.cache.invalidate(domain);
        return { record, mirrorQueued: false };
    }

    /** Снять правку; возвращает, была ли она. */
    async deleteOverride(
        domain: string,
        input: { userId: number; day: string; code: PlanIndicatorCode },
    ): Promise<PlanEditResult<boolean>> {
        const portalId = await this.prepare(domain);
        const removed = await this.repository.deleteOverride(
            portalId,
            input.userId,
            input.day,
            input.code,
        );
        await this.cache.invalidate(domain);
        return { record: removed, mirrorQueued: false };
    }

    /** Планы по дням выключены — 409 (до проверки права). */
    async assertEnabled(domain: string): Promise<void> {
        if (!(await this.periods.enabled(domain))) {
            throw new ConflictException(PLAN_DAYS_DISABLED_MESSAGE);
        }
    }

    /** Версии норм одной транзакцией, затем кэш и зеркало — один раз. */
    private async createNorms(
        domain: string,
        portalId: bigint,
        drafts: readonly PlanNormDraft[],
        validFrom: string,
    ): Promise<PlanEditResult<PlanNormRecord[]>> {
        const records = await this.repository.createNormVersions(
            portalId,
            drafts,
            new Date(),
        );
        const mirrorQueued = await this.finishNorms(domain, validFrom);
        return { record: records, mirrorQueued };
    }

    /** Настройка включена, портал есть, перенос и журнал применены. */
    private async prepare(domain: string): Promise<bigint> {
        await this.assertEnabled(domain);
        return this.periods.portalReady(domain);
    }

    /**
     * Сброс кэша и зеркало портала, если нормы начинаются (validFrom) не
     * позже конца текущего года (могут задеть текущий месяц, квартал или
     * год). Возвращает, поставлено ли зеркало.
     */
    private async finishNorms(
        domain: string,
        validFrom: string,
    ): Promise<boolean> {
        await this.cache.invalidate(domain);
        const year = planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.year,
            this.periods.today(domain),
        );
        if (validFrom > year.to) return false;
        return this.mirrors.enqueue(domain, PLAN_MIRROR_JOB_KIND.edit);
    }
}
