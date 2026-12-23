import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
    REPORT_DAY_STORE_MODE,
    resolveDigestRefreshIntervalMin,
    resolveReportDayStoreMode,
} from '@lib/portal-lib/store/app-settings';

const KPI = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];

/** Коды настроек — из схемы, не строками руками. */
const MODE_CODE = KPI.reportDayStoreMode.code;
const INTERVAL_CODE = KPI.digestRefreshIntervalMin.code;

/** Портал с включённым фоновым обновлением готовой копии дайджеста. */
export interface DigestRefreshSchedule {
    domain: string;
    /** Как часто обновлять, мин (больше 0). */
    intervalMin: number;
}

/**
 * Фоновое обновление копии дайджеста включено при режиме хранилища `on` и
 * интервале больше 0 (`digest_refresh_interval_min`, решение владельца
 * 22.12.2026). @Injectable без bitrix-состояния.
 */
@Injectable()
export class DigestRefreshSettingsReader {
    private readonly logger = new Logger(DigestRefreshSettingsReader.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    /** Все порталы, которым нужно обновление. */
    async schedules(): Promise<DigestRefreshSchedule[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records.flatMap(record => {
            const intervalMin = this.intervalOf(
                record.settings[MODE_CODE],
                record.settings[INTERVAL_CODE],
            );
            return intervalMin > 0
                ? [{ domain: record.domain, intervalMin }]
                : [];
        });
    }

    /**
     * Интервал обновления портала, мин; 0 — не обновляется. Сбой чтения —
     * 0: сегодняшние части тогда живут коротко, как раньше (не застывают).
     */
    async intervalOfDomain(domain: string): Promise<number> {
        try {
            const values = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.kpiSales,
            );
            return this.intervalOf(
                values.reportDayStoreMode,
                values.digestRefreshIntervalMin,
            );
        } catch (error) {
            this.logger.warn(
                `[${domain}] настройки обновления дайджеста не прочитаны: ${(error as Error).message}`,
            );
            return 0;
        }
    }

    private intervalOf(mode: unknown, interval: unknown): number {
        return resolveReportDayStoreMode(mode) === REPORT_DAY_STORE_MODE.on
            ? resolveDigestRefreshIntervalMin(interval)
            : 0;
    }
}
