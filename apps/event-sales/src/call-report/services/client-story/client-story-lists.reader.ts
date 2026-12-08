import { BitrixService } from '@lib/bitrix';
import { CALL_LIST_WINDOW_DAYS } from '@lib/call-lib/call-report/services/call-report-list-truth.types';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { ETimeZone } from '@lib/shared/lib/date';
import {
    SALES_LIST_CODES,
    SalesListReaderService,
    type SalesListRecord,
} from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import {
    CLIENT_STORY_DAYS,
    CLIENT_STORY_READ_LIMIT,
} from './client-story.types';
import {
    selectCallReport,
    type CallReportSelection,
} from './client-story-select.util';

const DAY_MS = 24 * 60 * 60_000;

/** Что прочитано из списков отчётности для истории клиента. */
export interface ClientStoryLists {
    /**
     * Записи «ОП История» по связке: {@link CLIENT_STORY_DAYS} дней до
     * звонка и несколько дней после (там отчёт о звонке); null — список не
     * прочитан (не заведён или Битрикс ответил ошибкой).
     */
    history: SalesListRecord[] | null;
    /** Отчёт о звонке и план за ним (из истории, нет — из «ОП KPI»). */
    selection: CallReportSelection;
}

/**
 * Чтение списков отчётности для истории клиента (правило client_story):
 * не больше ДВУХ чтений на звонок — «ОП История» по ссылкам связки и,
 * только если отчёта об этом звонке в ней нет, «ОП KPI» за дни звонка.
 *
 * НЕ @Injectable: создаётся `new` рядом с BitrixService и PortalModel
 * портала (правило CLAUDE.md про race condition инстансов битрикса).
 */
export class ClientStoryListsReader {
    private readonly reader: SalesListReaderService;
    /** Пояс портала: даты списка без пояса — его часы. */
    private readonly portalTz: ETimeZone;

    constructor(bitrix: BitrixService, portal: PortalModel) {
        this.reader = new SalesListReaderService(bitrix, portal);
        this.portalTz = portal.getTimezone();
    }

    async read(
        crmRefs: readonly string[],
        callAt: number,
        callerId: string | number | null | undefined,
    ): Promise<ClientStoryLists> {
        const dateTo = new Date(callAt + CALL_LIST_WINDOW_DAYS * DAY_MS);
        const history = await this.reader.tryRead(SALES_LIST_CODES.history, {
            crmRefs,
            dateFrom: new Date(callAt - CLIENT_STORY_DAYS * DAY_MS),
            dateTo,
            limit: CLIENT_STORY_READ_LIMIT,
        });
        const fromHistory = selectCallReport({
            records: history ?? [],
            callAt,
            callerId,
            portalTz: this.portalTz,
        });
        if (fromHistory.report) return { history, selection: fromHistory };
        const kpi = await this.reader.tryRead(SALES_LIST_CODES.kpi, {
            crmRefs,
            dateFrom: new Date(callAt - DAY_MS),
            dateTo,
            limit: CLIENT_STORY_READ_LIMIT,
        });
        return {
            history,
            selection: selectCallReport({
                records: kpi ?? [],
                callAt,
                callerId,
                portalTz: this.portalTz,
            }),
        };
    }
}
