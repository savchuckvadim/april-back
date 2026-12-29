import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalWorkingHours } from '@lib/portal-working-hours';
import { ETimeZone } from '@lib/shared/lib/date';

/** Настройки присмотра (из админки, на домен). */
export interface TmcRequestWatchOptions {
    /** Находим и пишем в лог, на портале ничего не меняем. */
    dryRun: boolean;
    /** Насколько давние отклонения ещё обрабатываем. */
    lookbackHours: number;
    /** Действий каждого вида за тик. */
    maxPerRun: number;
}

/** Один прогон присмотра по порталу; `bitrix` живёт только внутри него. */
export interface TmcWatchRun {
    domain: string;
    bitrix: BitrixService;
    portal: PortalModel;
    hours: PortalWorkingHours;
    tz: ETimeZone;
    now: Date;
    options: TmcRequestWatchOptions;
    warnings: string[];
}

/** Метка «уже сделано», чтобы тик не повторил действие. */
export interface TmcWatchMarks {
    has(key: string): Promise<boolean>;
    put(key: string): Promise<void>;
}
