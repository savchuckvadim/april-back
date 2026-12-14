import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { shiftIsoDay, type IsoDayRange } from '@lib/kpi-day-store';
import type { ReportGetFiltersDto } from '../../report/dto/kpi-report-request.dto';
import { ReportViewSettingsReader } from '../../report/services/report-view-settings.reader';
import { ReportKpiUseCase } from '../../report/use-cases/kpi-report.use-case';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import { DAY_STORE_CHECK_LOG_TAG } from '../constants/day-store.const';
import { toReportCounts } from '../lib/day-store-report-counts.util';
import { DayStoreCheckService } from './day-store-check.service';

/** Структура без привязки к пользователю: ростер от него не зависит. */
const ROSTER_PROBE_USER_ID = 0;

/**
 * Периоды самопроверки по местному «сегодня» портала: вчера, последние 7
 * дней по вчера и текущий месяц по вчера (если в нём уже есть день);
 * совпадающие (2-го и 8-го числа) — один раз.
 */
export function selfCheckPeriods(today: string): IsoDayRange[] {
    const yesterday = shiftIsoDay(today, -1);
    const monthStart = `${today.slice(0, 7)}-01`;
    const candidates: IsoDayRange[] = [
        { from: yesterday, to: yesterday },
        { from: shiftIsoDay(yesterday, -6), to: yesterday },
        ...(monthStart <= yesterday
            ? [{ from: monthStart, to: yesterday }]
            : []),
    ];
    const seen = new Set<string>();
    return candidates.filter(period => {
        const key = `${period.from}…${period.to}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * Ночная самопроверка (после ночной перечитки): тот же отчёт за вчера,
 * неделю и месяц по вчера — старым счётом (`ReportKpiUseCase`, батч в
 * Битрикс) и из хранилища, по сотрудникам отделов продаж портала. Итог —
 * в журнал; итог за вчера — ещё и в состояние вчерашнего дня. Готовность
 * дней проверяется ДО старого счёта (не считать отчёт впустую); старый
 * счёт — без «Просрочено (задачи)» (её не сверяют). Ошибка периода не
 * роняет ночную задачу. Битрикс — через PBXService.init внутри вызова.
 */
@Injectable()
export class DayStoreSelfCheckService {
    private readonly logger = new Logger(DayStoreSelfCheckService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly structure: BxDepartmentStructureService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly checks: DayStoreCheckService,
    ) {}

    async run(
        domain: string,
        today: string,
        now: Date = new Date(),
    ): Promise<void> {
        const departament = await this.salesUsers(domain);
        if (!departament.length) {
            this.logger.warn(
                `${DAY_STORE_CHECK_LOG_TAG} ${domain}: в отделах продаж нет сотрудников — самопроверки нет`,
            );
            return;
        }
        const view = {
            ...(await this.viewSettings.read(domain)),
            tasksOverdueEnabled: false,
        };
        const useCase = new ReportKpiUseCase();
        await useCase.init(domain, this.pbx, undefined, view);
        for (const period of selfCheckPeriods(today)) {
            try {
                const unready = await this.checks.unreadyDaysOf(
                    domain,
                    period.from,
                    period.to,
                );
                if (unready.length) {
                    this.logger.log(
                        `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${period.from}…${period.to}: ` +
                            `не готово дней ${unready.length} — самопроверка пропущена`,
                    );
                    continue;
                }
                const report = await useCase.generateKpiReport(
                    this.filtersOf(period, departament),
                    now,
                );
                await this.checks.check(
                    {
                        domain,
                        ...period,
                        departament,
                        view,
                        baseline: toReportCounts(report),
                        truncated: useCase.truncatedCells(),
                    },
                    now,
                    { writeCheckResult: true },
                );
            } catch (error) {
                this.logger.warn(
                    `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${period.from}…${period.to}: ` +
                        `самопроверка не выполнена — ${(error as Error).message}`,
                );
            }
        }
    }

    /** Сотрудники всех отделов продаж портала (без повторов). */
    private async salesUsers(domain: string): Promise<BXUserDto[]> {
        const { salesDepartments } = await this.structure.getStructure(
            domain,
            EDepartamentGroup.sales,
            ROSTER_PROBE_USER_ID,
        );
        const byId = new Map<string, BXUserDto>();
        for (const sales of salesDepartments ?? []) {
            for (const user of sales.allUsers ?? []) {
                const id = String(user.ID);
                if (!byId.has(id)) {
                    byId.set(id, {
                        ID: id,
                        NAME: user.NAME ?? '',
                        LAST_NAME: user.LAST_NAME ?? '',
                    });
                }
            }
        }
        return [...byId.values()];
    }

    private filtersOf(
        period: IsoDayRange,
        departament: BXUserDto[],
    ): ReportGetFiltersDto {
        return {
            dateFrom: period.from,
            dateTo: period.to,
            userIds: departament.map(user => user.ID),
            departament,
            userFieldId: '',
            dateFieldId: '',
            actionFieldId: '',
            currentActions: {},
        };
    }
}
