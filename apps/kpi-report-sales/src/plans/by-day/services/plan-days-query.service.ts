import {
    BadRequestException,
    ConflictException,
    Injectable,
} from '@nestjs/common';
import { daysInRange } from '@lib/kpi-day-store';
import { PLAN_INDICATOR_CODE_LIST } from '../../constants/plan-indicators.const';
import {
    PLAN_DAYS_DISABLED_MESSAGE,
    PLAN_NORM_PERIOD_UNIT,
    PLAN_PERIOD_BY_DAY_MAX_CELLS,
    PLAN_PERIOD_BY_DAY_MAX_DAYS,
    PLAN_PERIOD_MAX_DAYS,
} from '../constants/plan-days.const';
import { planNormPeriodOf } from '../domain/plan-calendar.util';
import {
    buildPlanCalendar,
    disabledPlanCalendar,
    planNormCatalog,
    toNormDto,
} from '../domain/plan-days.presenter';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    normStatuses,
    PLAN_NORM_STATUS,
} from '../domain/plan-norm-status.util';
import type {
    PlanCalendarRequestDto,
    PlanCalendarResponseDto,
} from '../dto/plan-calendar.dto';
import type { PlanLegacyImportResponseDto } from '../dto/plan-legacy-import.dto';
import type {
    PlanNormDto,
    PlanNormsListResponseDto,
} from '../dto/plan-norms.dto';
import type {
    PlanPeriodRequestDto,
    PlanPeriodResponseDto,
} from '../dto/plan-period.dto';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsSyncService } from './plan-fields-sync.service';
import { PlanPeriodService } from './plan-period.service';

/**
 * Чтения планов по дням для ручек: нормы с историей, календарь месяца,
 * план периода для потребителей, перенос или сверка полей по кнопке.
 * Выключенная настройка — пустой ответ с enabled = false (сверка — 409).
 * Без bitrix-состояния.
 */
@Injectable()
export class PlanDaysQueryService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
    ) {}

    async listNorms(domain: string): Promise<PlanNormsListResponseDto> {
        const today = this.periods.today(domain);
        const catalog = planNormCatalog();
        if (!(await this.periods.enabled(domain))) {
            return { enabled: false, today, norms: [], catalog };
        }
        const portalId = await this.periods.portalReady(domain);
        const norms = await this.repository.listNorms(portalId);
        const statuses = normStatuses(norms, today);
        return {
            enabled: true,
            today,
            norms: norms.flatMap(norm => {
                const status = statuses.get(norm.id);
                return status ? [toNormDto(norm, status)] : [];
            }),
            catalog,
        };
    }

    /** Версия нормы для ответа: состояние среди версий того же адресата. */
    async normDto(domain: string, norm: PlanNormRecord): Promise<PlanNormDto> {
        const portalId = await this.repository.requirePortalId(domain);
        const norms = await this.repository.listNorms(portalId);
        const status =
            normStatuses(norms, this.periods.today(domain)).get(norm.id) ??
            PLAN_NORM_STATUS.future;
        return toNormDto(norm, status);
    }

    async calendar(
        dto: PlanCalendarRequestDto,
    ): Promise<PlanCalendarResponseDto> {
        if (!(await this.periods.enabled(dto.domain))) {
            return disabledPlanCalendar(dto.month);
        }
        const { from, to } = planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.month,
            `${dto.month}-01`,
        );
        const detailed = await this.periods.calculateDetailed(dto.domain, {
            userIds: dto.userIds,
            codes: dto.codes,
            from,
            to,
            byDay: true,
        });
        return buildPlanCalendar(dto.month, from, to, detailed);
    }

    async period(dto: PlanPeriodRequestDto): Promise<PlanPeriodResponseDto> {
        assertPeriod(dto.from, dto.to, dto.byDay === true, {
            users: new Set(dto.userIds).size,
            codes: new Set(dto.codes ?? PLAN_INDICATOR_CODE_LIST).size,
        });
        const plans = await this.periods.calculateIfEnabled(dto.domain, {
            userIds: dto.userIds,
            codes: dto.codes,
            from: dto.from,
            to: dto.to,
            byDay: dto.byDay === true,
        });
        return plans ? { enabled: true, plans } : { enabled: false };
    }

    /** Перенос (если не было) или принудительная сверка полей по кнопке. */
    async importLegacy(
        domain: string,
        editorUserId: number,
    ): Promise<PlanLegacyImportResponseDto> {
        if (!(await this.periods.enabled(domain))) {
            throw new ConflictException(PLAN_DAYS_DISABLED_MESSAGE);
        }
        const portalId = await this.repository.requirePortalId(domain);
        const state = await this.sync.forceSync(domain, portalId, editorUserId);
        return {
            importedAt: state.importedAt ?? '',
            norms: state.importNorms,
            users: state.importUsers,
            reconciledAt: state.reconciledAt,
        };
    }
}

/** Размер запроса с разбивкой по дням: сотрудники и показатели. */
export interface PlanPeriodSize {
    users: number;
    codes: number;
}

/**
 * Период запроса: from ≤ to, не длиннее предела; с разбивкой по дням —
 * не больше 150 тыс. ячеек «сотрудник × день × показатель».
 */
export function assertPeriod(
    from: string,
    to: string,
    byDay: boolean,
    size: PlanPeriodSize = { users: 1, codes: 1 },
): void {
    if (from > to) {
        throw new BadRequestException(
            `Период: первый день ${from} позже последнего ${to}.`,
        );
    }
    const limit = byDay ? PLAN_PERIOD_BY_DAY_MAX_DAYS : PLAN_PERIOD_MAX_DAYS;
    if (daysInRange(from, to) > limit) {
        throw new BadRequestException(
            `Период ${from}..${to} длиннее ${limit} дней${byDay ? ' (с разбивкой по дням)' : ''}.`,
        );
    }
    const cells = size.users * size.codes * daysInRange(from, to);
    if (byDay && cells > PLAN_PERIOD_BY_DAY_MAX_CELLS) {
        throw new BadRequestException(
            `Разбивка по дням слишком велика: ${cells} ячеек «сотрудник × день × ` +
                `показатель», предел ${PLAN_PERIOD_BY_DAY_MAX_CELLS}. Сократите ` +
                'период, сотрудников или показатели.',
        );
    }
}
