import { Logger } from '@nestjs/common';
import { getCallContext, runWithCallContext } from '@lib/core/call-context';
import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { REPORT_BATCH_STRICT } from '../../../lib/event-report-batch';
import {
    KpiHistoryFilter,
    KpiHistoryListFields,
} from './kpi-history-list.fields';
import {
    KpiClientHistory,
    KpiHistoryRecord,
    NO_KPI_CLIENT_HISTORY,
} from './kpi-history.types';

/** Ключи команд батча истории — по выборке на ключ. */
export const KPI_HISTORY_CMD = {
    companyDone: 'kpi_history_company_done',
    ownRecentDone: 'kpi_history_company_own',
    dealPlans: 'kpi_history_deal_plans',
    ownDecisionPlans: 'kpi_history_deal_own',
} as const satisfies Record<keyof KpiClientHistory, string>;

type HistoryKey = keyof typeof KPI_HISTORY_CMD;

/** Подпись операции в тревогах и журнале сбоев Битрикса. */
export const KPI_HISTORY_OPERATION =
    'Отчёт «Звонки»: история клиента для автопризнаков (необязательное чтение)';

/**
 * Таймаут чтения истории, мс: короче таймаута записи отчёта и без
 * повторов — признак необязателен, отчёт ждать его не должен.
 */
export const KPI_HISTORY_TIMEOUT_MS = 12_000;

/** Что читать: id компании и сделки; null — эту историю не читать. */
export interface KpiHistoryRequest {
    companyId: number | null;
    dealId: number | null;
    /** Ответственный записей отчёта — для выборок «свои записи». */
    managerId: number;
    /** Свои записи по компании позже дня `YYYY-MM-DD`; null — не читать. */
    ownSinceDay: string | null;
}

/**
 * История клиента в «ОП KPI» для автоматических признаков — точные
 * выборки (новые первыми) одним HTTP-батчем на ТОМ ЖЕ инстансе Битрикса,
 * что и отчёт: записи «состоялся» по компании, свои записи «состоялся» за
 * последние N дней, планы «Звонок»/«Звонок по решению» по сделке и свои
 * планы «Звонок по решению». Звать до того, как отчёт начнёт копить свои
 * команды: батч инстанса общий, его отправка унесла бы и их.
 *
 * Обращение — со своим коротким таймаутом и без повторов (контекст вызова
 * библиотеки, не гонка обещаний: очередь команд инстанса очищается штатно)
 * и со своей подписью операции: тревога ядра Битрикса о неудачной попытке
 * (по общему правилу тревог — одна, повторов нет) читается как сбой
 * необязательного чтения, а не записи отчёта. Сбой не роняет отчёт: весь
 * батч не прошёл — вся история null, команда без ответа — её выборка null;
 * от читателя — одно предупреждение.
 *
 * Не @Injectable: инстанс Битрикса домена приходит в конструктор.
 */
export class KpiHistoryReader {
    private readonly logger = new Logger(KpiHistoryReader.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    async read(
        request: KpiHistoryRequest,
        fields: KpiHistoryListFields,
    ): Promise<KpiClientHistory> {
        const filters = this.filters(request, fields);
        const keys = Object.keys(filters) as HistoryKey[];
        if (!keys.length) return NO_KPI_CLIENT_HISTORY;
        for (const key of keys) {
            this.bitrix.batch.listItem.get(KPI_HISTORY_CMD[key], {
                IBLOCK_ID: fields.listId,
                filter: filters[key],
                select: fields.select(),
                ELEMENT_ORDER: { ID: 'DESC' },
            });
        }
        let results: IBitrixBatchResponseResult[];
        try {
            results = await runWithCallContext(
                {
                    ...getCallContext(),
                    operation: KPI_HISTORY_OPERATION,
                    requestTimeoutMs: KPI_HISTORY_TIMEOUT_MS,
                    requestRetries: 0,
                },
                () =>
                    this.bitrix.api.callBatchWithConcurrency(
                        1,
                        REPORT_BATCH_STRICT,
                    ),
            );
        } catch (error) {
            this.logger.warn(
                `история клиента не прочитана (компания ` +
                    `${request.companyId ?? '—'}, сделка ${request.dealId ?? '—'}): ` +
                    `${(error as Error).message} — автопризнаки не ставятся`,
            );
            return NO_KPI_CLIENT_HISTORY;
        }
        const dateTime = new PBXDateTime(this.portal);
        const missing: HistoryKey[] = [];
        const rowsOf = (key: HistoryKey): KpiHistoryRecord[] | null => {
            if (!keys.includes(key)) return null;
            const rows = this.pick(results, KPI_HISTORY_CMD[key]);
            if (!rows) {
                missing.push(key);
                return null;
            }
            return rows
                .map(row => fields.parse(row, dateTime))
                .filter((row): row is KpiHistoryRecord => row !== null);
        };
        const history: KpiClientHistory = {
            companyDone: rowsOf('companyDone'),
            ownRecentDone: rowsOf('ownRecentDone'),
            dealPlans: rowsOf('dealPlans'),
            ownDecisionPlans: rowsOf('ownDecisionPlans'),
        };
        if (missing.length) {
            this.logger.warn(
                `история клиента прочитана не вся (нет ответа: ${missing.join(', ')}) — ` +
                    'признак по ней не ставится',
            );
        }
        return history;
    }

    /** Фильтры нужных выборок; ненужные не попадают в пачку. */
    private filters(
        request: KpiHistoryRequest,
        fields: KpiHistoryListFields,
    ): Partial<Record<HistoryKey, KpiHistoryFilter>> {
        const out: Partial<Record<HistoryKey, KpiHistoryFilter>> = {};
        const done = fields.doneFilter();
        const plan = fields.planFilter();
        const own = fields.responsibleFilter(request.managerId);
        if (request.companyId !== null && request.companyId > 0) {
            const company = fields.crmFilter(`CO_${request.companyId}`);
            out.companyDone = { ...company, ...done };
            if (request.ownSinceDay !== null) {
                out.ownRecentDone = {
                    ...company,
                    ...own,
                    ...fields.dateAfterFilter(request.ownSinceDay),
                    ...done,
                };
            }
        }
        if (request.dealId !== null && request.dealId > 0) {
            const deal = fields.crmFilter(`D_${request.dealId}`);
            out.dealPlans = {
                ...deal,
                ...plan,
                ...fields.planTypesFilter(),
            };
            out.ownDecisionPlans = {
                ...deal,
                ...own,
                ...plan,
                ...fields.decisionTypeFilter(),
            };
        }
        return out;
    }

    /** Строки команды из ответа батча; не массив (ошибка команды) — null. */
    private pick(
        results: readonly IBitrixBatchResponseResult[],
        key: string,
    ): Record<string, unknown>[] | null {
        for (const chunk of results) {
            const value: unknown = chunk.result?.[key];
            if (Array.isArray(value)) {
                return value.filter(
                    (row): row is Record<string, unknown> =>
                        typeof row === 'object' && row !== null,
                );
            }
        }
        return null;
    }
}
