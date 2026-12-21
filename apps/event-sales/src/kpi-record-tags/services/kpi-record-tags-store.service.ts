import { Injectable, Logger } from '@nestjs/common';
import { format } from 'date-fns';
import { ru } from 'date-fns/locale';
import {
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
} from '@lib/kpi-day-store';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    REPORT_DAY_STORE_MODE,
    resolveReportDayStoreMode,
} from '@lib/portal-lib/store/app-settings/lib/report-day-store.const';
import { KPI_RECORD_TAGS_TEXT } from '../kpi-record-tags.const';

/** Строка хранилища и её новые признаки. */
export interface KpiStoreTagsUpdate {
    readonly elementId: number;
    readonly tags: readonly string[];
}

const ISO_MONTH = /^(\d{4})-(\d{2})$/;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Хранилище показателей KPI по дням после правки признаков: строки
 * обновляются сразу (не ждём дочитку), и подсказка, когда правку в отчёте
 * за закрытый месяц покажет только «Пересчитать» (отчёт посчитан из
 * Битрикса и лежит в кэше). Сбой — журнал, не ошибка: Битрикс уже
 * исправлен, хранилище догонит дочитка.
 */
@Injectable()
export class KpiRecordTagsStoreService {
    private readonly logger = new Logger(KpiRecordTagsStoreService.name);

    constructor(
        private readonly facts: KpiEventFactRepository,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    /** Обновить признаки строк; сколько строк хранилища изменено. */
    async updateTags(
        domain: string,
        updates: readonly KpiStoreTagsUpdate[],
        syncedAt: Date = new Date(),
    ): Promise<number> {
        if (!updates.length) return 0;
        try {
            const portalId = await this.portals.requirePortalId(domain);
            let updated = 0;
            for (const update of updates) {
                updated += await this.facts.updateTags(
                    portalId,
                    [update.elementId],
                    update.tags,
                    syncedAt,
                );
            }
            return updated;
        } catch (error) {
            this.logger.warn(
                `[${domain}] хранилище не обновлено (возьмёт дочитка): ${messageOf(error)}`,
            );
            return 0;
        }
    }

    /**
     * Подсказка про «Пересчитать»: месяц события раньше текущего, а портал
     * не считает отчёт из хранилища (режим не «on») — отчёт за закрытый
     * месяц лежит в кэше до «Пересчитать». Иначе — null.
     */
    async closedMonthNotice(
        domain: string,
        eventMonth: string | null,
        currentMonth: string,
    ): Promise<string | null> {
        if (!eventMonth || eventMonth >= currentMonth) return null;
        const parsed = ISO_MONTH.exec(eventMonth);
        if (!parsed) return null;
        if ((await this.dayStoreMode(domain)) === REPORT_DAY_STORE_MODE.on) {
            return null;
        }
        const monthStart = new Date(
            Number(parsed[1]),
            Number(parsed[2]) - 1,
            1,
        );
        return KPI_RECORD_TAGS_TEXT.closedMonth(
            format(monthStart, 'LLLL yyyy', { locale: ru }),
        );
    }

    private async dayStoreMode(domain: string): Promise<string> {
        try {
            const settings = (await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.kpiSales,
            )) as Record<string, unknown>;
            return resolveReportDayStoreMode(settings['reportDayStoreMode']);
        } catch (error) {
            this.logger.warn(
                `[${domain}] режим хранилища не прочитан: ${messageOf(error)}`,
            );
            return REPORT_DAY_STORE_MODE.off;
        }
    }
}
