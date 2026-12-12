import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { KPI_DIGEST_TASKS_DEFAULT_DAY_START_HOUR } from '../constants/digest-tasks.const';

/** Настройки задач дня дайджеста на портале. */
export interface DigestTasksSettings {
    /** `digest_tasks_enabled`: выключено — ни одного запроса задач. */
    enabled: boolean;
    /** Час начала рабочего дня по графику портала (8.5 = 8:30); сбой — 9. */
    dayStartHour: number;
}

/** Порт для use-case'а дайджеста (тесты подставляют свой). */
export interface DigestTasksSettingsPort {
    read(domain: string): Promise<DigestTasksSettings>;
}

const DISABLED: DigestTasksSettings = {
    enabled: false,
    dayStartHour: KPI_DIGEST_TASKS_DEFAULT_DAY_START_HOUR,
};

/**
 * Включены ли задачи в дайджесте (`digest_tasks_enabled` приложения
 * kpi-sales) и начало рабочего дня портала — тот же график, по которому
 * ночной заявке ставится срок (`PortalWorkingHoursService`: календарь
 * Битрикса, кэш на час, без графика — пн–пт 9–18).
 *
 * График читается только при включённой настройке. Fail-open: настройки не
 * прочитались — задачи выключены (дайджест не падает); график не прочитан —
 * 9:00. @Injectable без bitrix-состояния: инстанс берёт сам сервис графика
 * через PBXService на вызов.
 */
@Injectable()
export class DigestTasksSettingsReader implements DigestTasksSettingsPort {
    private readonly logger = new Logger(DigestTasksSettingsReader.name);

    constructor(
        private readonly appSettings: PortalAppSettingsService,
        private readonly workingHours: PortalWorkingHoursService,
    ) {}

    async read(domain: string): Promise<DigestTasksSettings> {
        let enabled: boolean;
        try {
            const values = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.kpiSales,
            );
            enabled = values.digestTasksEnabled === true;
        } catch (error) {
            this.logger.warn(
                `[${domain}] настройки дайджеста не прочитаны — задачи дня выключены: ${
                    (error as Error).message
                }`,
            );
            return { ...DISABLED };
        }
        if (!enabled) return { ...DISABLED };
        return { enabled: true, dayStartHour: await this.dayStartHour(domain) };
    }

    private async dayStartHour(domain: string): Promise<number> {
        try {
            const { hours } = await this.workingHours.resolve(domain);
            return hours.startHour;
        } catch (error) {
            this.logger.warn(
                `[${domain}] график портала не прочитан — начало рабочего дня 9:00: ${
                    (error as Error).message
                }`,
            );
            return KPI_DIGEST_TASKS_DEFAULT_DAY_START_HOUR;
        }
    }
}
