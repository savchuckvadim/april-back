import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import { PLAN_INDICATOR_CODE_LIST } from '../../constants/plan-indicators.const';
import { PlanTargetsService } from '../../domain/plan-targets.service';
import { PlanUserFieldsService } from '../../domain/plan-user-fields.service';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_LOCK_TTL_MS,
    planMirrorLockKey,
} from '../constants/plan-days.const';
import { planFieldOverflowAlert } from '../constants/plan-mirror.const';
import type { PlanPeriodResult } from '../domain/plan-days.types';
import {
    mirrorOverflows,
    mirrorPeriods,
    mirrorWrites,
    type PlanFieldValue,
    type PlanMirrorPeriod,
} from '../domain/plan-mirror.util';
import { PlanCalcService } from './plan-calc.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsReader } from './plan-fields.reader';
import { PlanFieldsSyncService } from './plan-fields-sync.service';
import { PlanJournalService } from './plan-journal.service';
import { PlanLockService, type PlanLock } from './plan-lock.service';
import { PlanRosterService } from './plan-roster.service';
import { PlanCalendarUnavailableError } from './plan-work-calendar.service';

/** Замок зеркала портала занят — задача откладывается (без счёта попыток). */
export class PlanMirrorBusyError extends Error {
    constructor(domain: string) {
        super(`Зеркало планов ${domain} уже пишется — задача отложена`);
        this.name = 'PlanMirrorBusyError';
    }
}

/** Итог записи зеркала. */
export interface PlanMirrorOutcome {
    /** Сотрудников, которым записаны отличающиеся поля. */
    updated: number;
    /** Сколько полей записано. */
    fields: number;
}

/** Период, план которого не посчитался. */
interface PlanMirrorFailure {
    period: PlanMirrorPeriod;
    reason: unknown;
}

const NOTHING_WRITTEN: PlanMirrorOutcome = { updated: 0, fields: 0 };

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const describePeriod = (period: PlanMirrorPeriod): string =>
    `${period.periodType} ${period.from}..${period.to}`;

/**
 * Чем закончить задачу, если часть периодов не посчиталась: любой сбой не
 * из-за календаря — он (Bull повторит задачу); только календарь — общий
 * `PlanCalendarUnavailableError` (воркер отложит задачу без счёта попыток).
 */
function failureOf(failures: readonly PlanMirrorFailure[]): Error {
    const other = failures.find(
        item => !(item.reason instanceof PlanCalendarUnavailableError),
    );
    if (other) {
        return other.reason instanceof Error
            ? other.reason
            : new Error(messageOf(other.reason));
    }
    return new PlanCalendarUnavailableError(
        failures
            .map(
                item =>
                    `${describePeriod(item.period)}: ${messageOf(item.reason)}`,
            )
            .join('; '),
    );
}

/**
 * Зеркало планов по дням в поля пользователя `UF_USR_A_SALES_PLAN_*`
 * (обратная совместимость): план ПО НОРМАМ на текущий период задания плана
 * показателя (месяц, квартал или год из конфига) целиком, целым числом —
 * без долей дня и правок числа (отсутствия и правки живут только в новом
 * расчёте). Перед записью поля читаются; пишутся только отличия (пусто и
 * 0 — одно и то же), только активным сотрудникам, только показатели с
 * нормой — так каждая запись сама чинит упавшие прежде.
 *
 * Ростер — `PlanRosterService` (отделы продаж и все с личными нормами).
 * Один портал — одна запись за раз: замок в Redis вокруг журнала, расчёта
 * и записи; занят — `PlanMirrorBusyError` (воркер откладывает задачу).
 * Под замком сначала первый перенос полей (если не было) и журнал
 * сохранений старым окном — зеркало не затирает то, что сохранили там.
 * Периоды (месяц, квартал, год) считаются отдельно со строгим календарём:
 * посчитанные пишутся, упавшие — ошибкой после записи (календарь —
 * `PlanCalendarUnavailableError`, задача отложится; иное — повтор).
 * Запись — строгим батчем (ошибка команды — сбой). План больше потолка
 * integer-поля (2³¹ − 1) не пишется — warn и тревога, остальное пишется.
 * Работает только в воркере очереди. Без bitrix-состояния.
 */
@Injectable()
export class PlanMirrorService {
    private readonly logger = new Logger(PlanMirrorService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly calc: PlanCalcService,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
        private readonly journal: PlanJournalService,
        private readonly config: PlansConfigService,
        private readonly roster: PlanRosterService,
        private readonly locks: PlanLockService,
    ) {}

    /** Записать отличия; сбой Битрикса или календаря — исключение. */
    async mirror(
        domain: string,
        now: Date = new Date(),
    ): Promise<PlanMirrorOutcome> {
        const lock = await this.locks.acquire(
            planMirrorLockKey(domain),
            PLAN_MIRROR_LOCK_TTL_MS,
        );
        if (!lock) throw new PlanMirrorBusyError(domain);
        try {
            const portalId = await this.repository.requirePortalId(domain);
            await this.sync.ensureSynced(domain, portalId);
            await this.journal.applyHeld(domain, portalId);
            const userIds = await this.roster.rosterOf(domain, portalId);
            return await this.write(domain, portalId, userIds, lock, now);
        } finally {
            await this.locks.release(lock);
        }
    }

    private async write(
        domain: string,
        portalId: bigint,
        userIds: number[],
        lock: PlanLock,
        now: Date,
    ): Promise<PlanMirrorOutcome> {
        if (!userIds.length) return NOTHING_WRITTEN;
        const config = await this.config.getConfig(domain);
        const periods = mirrorPeriods(
            config.indicators,
            PLAN_INDICATOR_CODE_LIST,
            portalToday(domain, now),
        );
        const settled = await Promise.allSettled(
            periods.map(period =>
                this.calc.calculateStrict(domain, portalId, {
                    userIds,
                    codes: period.codes,
                    from: period.from,
                    to: period.to,
                    normsOnly: true,
                }),
            ),
        );
        const plans: PlanPeriodResult[] = [];
        const failures: PlanMirrorFailure[] = [];
        settled.forEach((item, index) => {
            if (item.status === 'fulfilled') plans.push(item.value);
            else failures.push({ period: periods[index], reason: item.reason });
        });
        const outcome = plans.length
            ? await this.writePlans(domain, userIds, plans, lock)
            : NOTHING_WRITTEN;
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало планов в поля — ` +
                `сотрудников ${outcome.updated}, полей ${outcome.fields} ` +
                `(${periods.map(describePeriod).join(', ')})` +
                (failures.length
                    ? `; не посчитаны: ${failures.map(item => describePeriod(item.period)).join(', ')}`
                    : ''),
        );
        if (failures.length) throw failureOf(failures);
        return outcome;
    }

    /** Отличия посчитанных периодов — в поля строгим батчем. */
    private async writePlans(
        domain: string,
        userIds: number[],
        plans: readonly PlanPeriodResult[],
        lock: PlanLock,
    ): Promise<PlanMirrorOutcome> {
        const { bitrix } = await this.pbx.init(domain);
        const fields = await new PlanFieldsReader(bitrix).readByIds(userIds);
        this.warnOverflows(domain, mirrorOverflows(plans, fields));
        const items = mirrorWrites(plans, fields);
        if (!items.length) return NOTHING_WRITTEN;
        await this.locks.extendOrFail(lock, PLAN_MIRROR_LOCK_TTL_MS);
        await new PlanUserFieldsService(
            domain,
            this.pbx,
            bitrix,
        ).ensureInstalled();
        const updated = await new PlanTargetsService(bitrix).saveTargets(
            items,
            { strict: true },
        );
        return { updated, fields: items.length };
    }

    /** План больше потолка integer-поля: не пишется — warn и тревога. */
    private warnOverflows(
        domain: string,
        overflows: readonly PlanFieldValue[],
    ): void {
        if (!overflows.length) return;
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${planFieldOverflowAlert(domain, 'mirror', overflows)}`,
            { telegram: true, domain },
        );
    }
}
