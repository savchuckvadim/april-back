import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { REPORT_BATCH_STRICT } from '../../../lib/event-report-batch';
import { KpiHistoryListFields } from './kpi-history-list.fields';
import {
    KpiClientHistory,
    KpiHistoryRecord,
    NO_KPI_CLIENT_HISTORY,
} from './kpi-history.types';

/** Ключи команд батча истории: по одной на привязку. */
export const KPI_HISTORY_CMD = {
    company: 'kpi_history_company',
    deal: 'kpi_history_deal',
} as const;

type HistoryKind = keyof typeof KPI_HISTORY_CMD;

/** Что читать: id компании и сделки; null — эту историю не читать. */
export interface KpiHistoryRequest {
    companyId: number | null;
    dealId: number | null;
}

const CRM_REF_PREFIX: Record<HistoryKind, string> = {
    company: 'CO_',
    deal: 'D_',
};

/**
 * История клиента в «ОП KPI» для автоматических признаков: последние
 * записи (первая страница, новые первыми) по привязке компании и сделки —
 * обе команды одним HTTP-батчем на ТОМ ЖЕ инстансе Битрикса, что и отчёт.
 * Звать до того, как отчёт начнёт копить свои команды: батч инстанса
 * общий, его отправка унесла бы и их.
 *
 * Сбой не роняет отчёт: весь батч не прошёл — обе истории null, команда
 * без ответа — её история null; в журнал — предупреждение.
 *
 * Не @Injectable: инстанс Битрикса домена приходит в конструктор.
 */
export class KpiHistoryReader {
    private readonly logger = new Logger(KpiHistoryReader.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    async read(request: KpiHistoryRequest): Promise<KpiClientHistory> {
        const wanted = this.wanted(request);
        if (!wanted.length) return NO_KPI_CLIENT_HISTORY;
        const fields = KpiHistoryListFields.from(this.portal);
        if (!fields) {
            this.logger.warn(
                'история клиента не прочитана: в слепке портала нет списка ' +
                    '«ОП KPI» или его поля привязки — автопризнаки не ставятся',
            );
            return NO_KPI_CLIENT_HISTORY;
        }
        for (const [kind, ref] of wanted) {
            this.bitrix.batch.listItem.get(KPI_HISTORY_CMD[kind], {
                IBLOCK_ID: fields.listId,
                filter: fields.crmFilter(ref),
                select: fields.select(),
                ELEMENT_ORDER: { ID: 'DESC' },
            });
        }
        let results: IBitrixBatchResponseResult[];
        try {
            results = await this.bitrix.api.callBatchWithConcurrency(
                1,
                REPORT_BATCH_STRICT,
            );
        } catch (error) {
            this.logger.warn(
                `история клиента не прочитана (${wanted
                    .map(([, ref]) => ref)
                    .join(', ')}): ${(error as Error).message} — ` +
                    'автопризнаки не ставятся',
            );
            return NO_KPI_CLIENT_HISTORY;
        }
        const dateTime = new PBXDateTime(this.portal);
        const rowsOf = (kind: HistoryKind): KpiHistoryRecord[] | null => {
            if (!wanted.some(([wantedKind]) => wantedKind === kind)) {
                return null;
            }
            const rows = this.pick(results, KPI_HISTORY_CMD[kind]);
            if (!rows) {
                this.logger.warn(
                    `история клиента (${kind}) не прочитана: в ответе батча ` +
                        'нет строк — признак по ней не ставится',
                );
                return null;
            }
            return rows
                .map(row => fields.parse(row, dateTime))
                .filter((row): row is KpiHistoryRecord => row !== null);
        };
        return { company: rowsOf('company'), deal: rowsOf('deal') };
    }

    private wanted(request: KpiHistoryRequest): [HistoryKind, string][] {
        const ids: Record<HistoryKind, number | null> = {
            company: request.companyId,
            deal: request.dealId,
        };
        return (Object.keys(ids) as HistoryKind[]).flatMap(kind => {
            const id = ids[kind];
            return id !== null && id > 0
                ? [
                      [kind, `${CRM_REF_PREFIX[kind]}${id}`] as [
                          HistoryKind,
                          string,
                      ],
                  ]
                : [];
        });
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
