import {
    BadRequestException,
    ConflictException,
    Injectable,
} from '@nestjs/common';
import { daysInRange } from '@lib/kpi-day-store';
import { PLAN_INDICATOR_CODE_LIST } from '../../constants/plan-indicators.const';
import {
    inPlanPerimeter,
    planPerimeterNorms,
    planPerimeterUserIds,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import {
    PLAN_CALENDAR_MAX_DAYS,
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
import { actingNorms, actingUserIds } from '../domain/plan-norm-acting.util';
import {
    normStatuses,
    PLAN_NORM_FUTURE_STATE,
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
import { PlanRosterService } from './plan-roster.service';

/**
 * Чтения планов по дням для ручек: нормы с историей, календарь месяца,
 * план периода для потребителей, первый перенос полей по кнопке.
 * Выключенная настройка — пустой ответ с enabled = false (перенос — 409).
 * Нормы и календарь настройку сами НЕ читают: её один раз читает ручка
 * (`enabled`) и по ней зовёт либо пустой ответ (`disabledNorms`,
 * `disabledCalendar`), либо чтение с проверенным периметром — включение
 * настройки между двумя чтениями не отдаст данных без периметра.
 * Без bitrix-состояния.
 */
@Injectable()
export class PlanDaysQueryService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
        private readonly roster: PlanRosterService,
    ) {}

    /** Включены ли планы по дням (чтения: выключено — без проверки права). */
    enabled(domain: string): Promise<boolean> {
        return this.periods.enabled(domain);
    }

    /** Нормы при выключенной настройке: пусто, без права и периметра. */
    disabledNorms(domain: string): PlanNormsListResponseDto {
        return {
            enabled: false,
            today: this.periods.today(domain),
            norms: [],
            acting: [],
            catalog: planNormCatalog(),
        };
    }

    /**
     * Версии норм в периметре того, кто спрашивает (настройка включена —
     * проверила ручка): личные — сотрудников периметра, «для всех» — все;
     * и что действует сегодня у сотрудников продаж периметра (acting).
     */
    async listNorms(
        domain: string,
        perimeter: PlanPerimeter,
    ): Promise<PlanNormsListResponseDto> {
        const today = this.periods.today(domain);
        const catalog = planNormCatalog();
        const portalId = await this.periods.portalReady(domain);
        const [all, sales] = await Promise.all([
            this.repository.listNorms(portalId),
            this.roster.salesUserIdsOrNull(domain),
        ]);
        const norms = planPerimeterNorms(perimeter, all);
        const states = normStatuses(norms, today);
        const people = actingUserIds(
            sales,
            userId => inPlanPerimeter(perimeter, userId),
            norms,
        );
        return {
            enabled: true,
            today,
            norms: norms.flatMap(norm => {
                const state = states.get(norm.id);
                return state ? [toNormDto(norm, state)] : [];
            }),
            acting: actingNorms(norms, people, today),
            catalog,
        };
    }

    /**
     * Версии норм для ответа (в том же порядке): состояние каждой среди
     * версий того же адресата и общих норм показателя (перекрытие личной)
     * — одним чтением норм портала на все.
     */
    async normDtos(
        domain: string,
        records: readonly PlanNormRecord[],
    ): Promise<PlanNormDto[]> {
        const portalId = await this.repository.requirePortalId(domain);
        const states = normStatuses(
            await this.repository.listNorms(portalId),
            this.periods.today(domain),
        );
        return records.map(norm =>
            toNormDto(norm, states.get(norm.id) ?? PLAN_NORM_FUTURE_STATE),
        );
    }

    /** Календарь при выключенной настройке: пусто, без права и периметра. */
    disabledCalendar(month: string): PlanCalendarResponseDto {
        return disabledPlanCalendar(month);
    }

    /**
     * Календарь месяца (настройка включена — проверила ручка): только
     * сотрудники периметра, чужие молча отброшены.
     */
    async calendar(
        dto: PlanCalendarRequestDto,
        perimeter: PlanPerimeter,
    ): Promise<PlanCalendarResponseDto> {
        const userIds = planPerimeterUserIds(perimeter, dto.userIds);
        const { from, to } = planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.month,
            `${dto.month}-01`,
        );
        assertPeriod(
            from,
            to,
            true,
            {
                users: new Set(userIds).size,
                codes: new Set(dto.codes ?? PLAN_INDICATOR_CODE_LIST).size,
            },
            PLAN_CALENDAR_MAX_DAYS,
        );
        const detailed = await this.periods.calculateDetailed(dto.domain, {
            userIds,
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

    /**
     * Первый перенос полей по кнопке: нормы уже есть — «уже перенесено»,
     * без изменений (принудительной сверки нет).
     */
    async importLegacy(
        domain: string,
        editorUserId: number,
    ): Promise<PlanLegacyImportResponseDto> {
        if (!(await this.periods.enabled(domain))) {
            throw new ConflictException(PLAN_DAYS_DISABLED_MESSAGE);
        }
        const portalId = await this.repository.requirePortalId(domain);
        const { state, alreadyImported } = await this.sync.importLegacy(
            domain,
            portalId,
            editorUserId,
        );
        return {
            alreadyImported,
            importedAt: state.importedAt,
            norms: alreadyImported ? 0 : state.importNorms,
            users: alreadyImported ? 0 : state.importUsers,
        };
    }
}

/** Размер запроса с разбивкой по дням: сотрудники и показатели. */
export interface PlanPeriodSize {
    users: number;
    codes: number;
}

/**
 * Период запроса: from ≤ to, не длиннее предела (`maxDays` — свой, у
 * календаря месяца — один месяц); с разбивкой по дням — не больше 150 тыс.
 * ячеек «сотрудник × день × показатель».
 */
export function assertPeriod(
    from: string,
    to: string,
    byDay: boolean,
    size: PlanPeriodSize = { users: 1, codes: 1 },
    maxDays?: number,
): void {
    if (from > to) {
        throw new BadRequestException(
            `Период: первый день ${from} позже последнего ${to}.`,
        );
    }
    const limit =
        maxDays ?? (byDay ? PLAN_PERIOD_BY_DAY_MAX_DAYS : PLAN_PERIOD_MAX_DAYS);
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
