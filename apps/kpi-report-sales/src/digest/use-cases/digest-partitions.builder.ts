import type { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    buildAirtimeFilter,
    fetchAirtimeRows,
} from '../../airtime/lib/voximplant-fetch.util';
import {
    KPI_DIGEST_BATCH_CONTEXT,
    KPI_DIGEST_CALL_ROWS_CAP,
    KPI_DIGEST_ELEMENTS_CAP,
    KPI_DIGEST_PLAN_ACTION_CODES,
} from '../constants/digest.const';
import { reduceCallRows } from '../lib/digest-calls.util';
import {
    digestSelectFields,
    type DigestListFields,
} from '../lib/digest-list-fields.util';
import { loadListElements } from '../lib/digest-page-loader';
import { dayBounds } from '../lib/digest-period.util';
import { mapListElementToRecord } from '../lib/digest-record.mapper';
import {
    reduceDayRecords,
    reducePlannedRecords,
} from '../lib/digest-reduce.util';
import type {
    DigestCallsPartition,
    DigestDayPartition,
    DigestPlannedPartition,
} from '../types/digest-partition.type';

/**
 * Сборка партиций дня дайджеста по всему порталу (без кэша — кэширует
 * `DigestUseCase`): события дня, «запланировано на начало дня», звонки дня.
 * НЕ Injectable: инстанс api портала — параметр конструктора.
 */
export class DigestPartitionsBuilder {
    constructor(
        private readonly api: BitrixBaseApi,
        private readonly fields: DigestListFields,
        private readonly domain: string,
        private readonly logger: Logger,
    ) {}

    /** События дня: все элементы списка с event_date внутри дня, весь портал. */
    async buildDay(date: IsoDate): Promise<DigestDayPartition> {
        const { eventDate } = this.fields;
        const bounds = dayBounds(date);
        const { rows, total, truncated } = await loadListElements(this.api, {
            listId: this.fields.listId,
            filter: {
                [`>${eventDate.filterKey}`]: bounds.bitrixFrom,
                [`<${eventDate.filterKey}`]: bounds.bitrixTo,
            },
            select: digestSelectFields(this.fields),
            cap: KPI_DIGEST_ELEMENTS_CAP,
            context: `${KPI_DIGEST_BATCH_CONTEXT}: события ${date}`,
        });
        this.warnIfTruncated('события', date, total, truncated);
        const records = rows.map(row =>
            mapListElementToRecord(row, this.fields),
        );
        return reduceDayRecords(date, records, {
            elements: total,
            truncated,
            builtAt: new Date().toISOString(),
        });
    }

    /**
     * «Запланировано на начало дня»: план/перенос с дедлайном в этот день,
     * созданные ДО его начала. Нет поля plan_date или item'ов plan/pound —
     * партиция пустая с предупреждением (не ошибка: событий дня это не
     * касается).
     */
    async buildPlanned(
        date: IsoDate,
        warnings: string[],
    ): Promise<DigestPlannedPartition> {
        const { eventAction, eventDate, planDate } = this.fields;
        const builtAt = new Date().toISOString();
        const empty = (): DigestPlannedPartition => ({
            date,
            byUser: {},
            elements: 0,
            truncated: false,
            builtAt,
        });

        if (!planDate) {
            warnings.push(
                'В списке sales_kpi нет поля «дата плана» — «запланировано на начало дня» недоступно.',
            );
            return empty();
        }
        const actionIds = KPI_DIGEST_PLAN_ACTION_CODES.map(
            code => this.fields.actionItemsByCode.get(code)?.bitrixId,
        ).filter((id): id is string => !!id);
        if (!actionIds.length) {
            warnings.push(
                'На портале нет действий plan/pound — «запланировано на начало дня» недоступно.',
            );
            return empty();
        }

        const bounds = dayBounds(date);
        const { rows, total, truncated } = await loadListElements(this.api, {
            listId: this.fields.listId,
            filter: {
                [eventAction.filterKey]: actionIds,
                [`>=${planDate.filterKey}`]: bounds.bitrixFrom,
                [`<${planDate.filterKey}`]: bounds.bitrixTo,
                [`<${eventDate.filterKey}`]: bounds.bitrixFrom,
            },
            select: digestSelectFields(this.fields),
            cap: KPI_DIGEST_ELEMENTS_CAP,
            context: `${KPI_DIGEST_BATCH_CONTEXT}: план на ${date}`,
        });
        this.warnIfTruncated('план', date, total, truncated);
        const records = rows.map(row =>
            mapListElementToRecord(row, this.fields),
        );
        return reducePlannedRecords(date, records, {
            elements: total,
            truncated,
            builtAt,
        });
    }

    /** Фактические звонки дня по всему порталу (voximplant). */
    async buildCalls(date: IsoDate): Promise<DigestCallsPartition> {
        const bounds = dayBounds(date);
        const { rows, truncated } = await fetchAirtimeRows(
            this.api,
            buildAirtimeFilter(undefined, date, bounds.nextDate),
            KPI_DIGEST_CALL_ROWS_CAP,
            this.logger,
            { portal: this.domain },
        );
        this.warnIfTruncated('звонки', date, rows.length, truncated);
        return reduceCallRows(date, rows, {
            truncated,
            builtAt: new Date().toISOString(),
        });
    }

    private warnIfTruncated(
        what: string,
        date: IsoDate,
        total: number,
        truncated: boolean,
    ): void {
        if (!truncated) return;
        this.logger.error(
            `[${this.domain}] ${what} за ${date}: ${total} строк — выгрузка ` +
                'обрезана по лимиту, партиция помечена truncated',
        );
    }
}
