import { Injectable, Logger } from '@nestjs/common';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { sameSaleSourceSet } from '@lib/shared/lib/deal-finance/sale-source-field';
import { SaleSourceDealWriter } from '../../event-report/services/sale-source/sale-source-deal.writer';
import { pickSaleSourceDeal } from '../../event-report/services/sale-source/sale-source-deal.pick';
import { SaleSourceFinanceCacheService } from '../../event-report/services/sale-source/sale-source-finance-cache.service';
import {
    KPI_RECORD_DEAL_SYNC,
    KPI_RECORD_LIST,
    KPI_RECORD_TAGS_ROLE,
    KPI_RECORD_TAGS_TEXT,
    type KpiRecordDealSync,
} from '../kpi-record-tags.const';
import type { KpiRecordTagsSaveDto } from '../dto/kpi-record-tags-request.dto';
import type { KpiRecordTagsSaveResponseDto } from '../dto/kpi-record-tags-response.dto';
import {
    recordedSaleSources,
    saleSourcesOfTags,
} from '../lib/kpi-record-tags-merge';
import { localDayOf } from '../lib/kpi-record-dates';
import type { KpiRecordRow } from '../services/kpi-record.reader';
import { KpiRecordTagsJournalService } from '../services/kpi-record-tags-journal.service';
import { KpiRecordTagsStoreService } from '../services/kpi-record-tags-store.service';
import type { KpiRecordTagsWriteOutcome } from './kpi-record-tags-rows.writer';
import type { KpiRecordTagsTarget } from './kpi-record-tags-target.loader';

/** Месяц `YYYY-MM` (формат dayjs). */
const MONTH_FORMAT = 'YYYY-MM';

/** Источники продажи финала до и после правки. */
interface SaleSourceChange {
    /** Записанные до правки — и ушедшие из каталога ({@link recordedSaleSources}). */
    readonly before: readonly string[];
    /** Источники каталога после правки — их и пишем в сделку. */
    readonly after: readonly string[];
}

/** Итог поля сделки: что стало и id записанной сделки. */
interface DealSync {
    readonly status: KpiRecordDealSync;
    readonly dealId: number | null;
}

const dealSync = (
    status: KpiRecordDealSync,
    dealId: number | null = null,
): DealSync => ({ status, dealId });

/** Подсказка о поле сделки; null — подсказывать нечего. */
const DEAL_SYNC_NOTICE: Partial<Record<KpiRecordDealSync, string>> = {
    [KPI_RECORD_DEAL_SYNC.failed]: KPI_RECORD_TAGS_TEXT.dealNotSynced,
    [KPI_RECORD_DEAL_SYNC.ambiguous]: KPI_RECORD_TAGS_TEXT.dealAmbiguous,
};

/**
 * Что делается после записи строк в Битрикс: хранилище показателей (сразу,
 * не ждём дочитку), поле основной сделки (у финала «Продажа» оно
 * выравнивается по записи при КАЖДОМ сохранении — так чинится и прежний
 * сбой) и кэш «Финансов», журнал правки и подсказка. Ни один шаг не
 * отменяет уже записанную правку: сбой — в подсказку и журнал приложения.
 * Инстанс Битрикса приходит в target (не хранится в this).
 */
@Injectable()
export class KpiRecordTagsAftermath {
    private readonly logger = new Logger(KpiRecordTagsAftermath.name);

    constructor(
        private readonly store: KpiRecordTagsStoreService,
        private readonly journal: KpiRecordTagsJournalService,
        private readonly financeCache: SaleSourceFinanceCacheService,
    ) {}

    async complete(
        dto: KpiRecordTagsSaveDto,
        target: KpiRecordTagsTarget,
        outcome: KpiRecordTagsWriteOutcome,
    ): Promise<KpiRecordTagsSaveResponseDto> {
        const { results, failures } = outcome;
        const [kpiResult] = results;
        const kpi = kpiResult.row;
        const storeUpdated = await this.store.updateTags(
            dto.domain,
            results
                .filter(
                    result =>
                        result.written &&
                        result.row.listKind === KPI_RECORD_LIST.kpi,
                )
                .map(result => ({
                    elementId: result.row.facts.elementId,
                    tags: result.tags,
                })),
        );
        const saleSource: SaleSourceChange | null = target.isSaleFinal
            ? {
                  before: recordedSaleSources(kpi.facts.tags, target.catalog),
                  after: saleSourcesOfTags(kpiResult.tags, target.catalog),
              }
            : null;
        const deal = saleSource
            ? await this.syncDeal(dto.domain, target, kpi, saleSource)
            : dealSync(KPI_RECORD_DEAL_SYNC.skipped);

        const dateTime = new PBXDateTime(target.portal);
        const eventMonth =
            dateTime
                .fromField(kpi.facts.eventDate)
                ?.toDayjs()
                .format(MONTH_FORMAT) ?? null;
        const uniq = results
            .slice(1)
            .filter(result => result.row.listKind === KPI_RECORD_LIST.kpi);
        const history =
            results.find(
                result => result.row.listKind === KPI_RECORD_LIST.history,
            ) ?? null;
        const failedRows = [
            ...results
                .filter(result => !result.written)
                .map(result => ({
                    list: result.row.listKind,
                    elementId: result.row.facts.elementId as number | null,
                    error: result.error ?? '',
                })),
            ...failures,
        ];
        await this.journal.append(dto.domain, eventMonth, {
            at: new Date().toISOString(),
            by: {
                id: Number(dto.requesterUserId),
                name: target.access.requesterName,
                role: target.access.allowed
                    ? target.access.role
                    : KPI_RECORD_TAGS_ROLE.self,
            },
            responsibleId: kpi.facts.responsibleId,
            kpiElementId: kpi.facts.elementId,
            historyElementId: history?.row.facts.elementId ?? null,
            uniqElementIds: uniq.map(result => result.row.facts.elementId),
            eventDate: kpi.facts.eventDate,
            before: kpi.facts.tags,
            after: kpiResult.tags,
            saleSource,
            storeUpdated,
            failedRows,
            dealSync: deal.status,
        });

        const closedMonth = await this.store.closedMonthNotice(
            dto.domain,
            eventMonth,
            dateTime.now().toDayjs().format(MONTH_FORMAT),
        );
        const notices = [
            failedRows.length ? KPI_RECORD_TAGS_TEXT.partial : null,
            DEAL_SYNC_NOTICE[deal.status] ?? null,
            closedMonth,
        ].filter((text): text is string => Boolean(text));
        return {
            kpiElementId: kpi.facts.elementId,
            historyElementId: history?.row.facts.elementId ?? null,
            uniqElementIds: uniq.map(result => result.row.facts.elementId),
            tags: [...kpiResult.tags],
            rows: [
                ...results.map(result => ({
                    list: result.row.listKind,
                    elementId: result.row.facts.elementId,
                    written: result.written,
                    error: result.error,
                })),
                ...failures.map(failure => ({
                    list: failure.list,
                    elementId: failure.elementId,
                    written: false,
                    error: failure.error,
                })),
            ],
            storeUpdated,
            saleSourceDealId: deal.dealId,
            notice: notices.length ? notices.join(' ') : null,
        };
    }

    /**
     * Поле основной сделки = текущие источники записи «Продажа» (коды
     * через запятую, одним полем), если в сделке сейчас не тот же набор
     * (порядок не важен — каталог могли переставить). Не
     * сравниваем с прежними признаками записи: так прошлый сбой записи в
     * сделку чинится следующим сохранением. Сделку не угадываем
     * ({@link pickSaleSourceDeal}): не определилась однозначно — не пишем,
     * подсказка и журнал. Запись без источников ни до, ни после (старые
     * продажи, постпродажа, ТМЦ) сделку не трогает. Кэш «Финансов» — только
     * когда значение в сделке правда изменилось.
     */
    private async syncDeal(
        domain: string,
        target: KpiRecordTagsTarget,
        kpi: KpiRecordRow,
        change: SaleSourceChange,
    ): Promise<DealSync> {
        const hadSources =
            saleSourcesOfTags(change.before, target.catalog).length > 0;
        if (!change.after.length && !hadSources) {
            return dealSync(KPI_RECORD_DEAL_SYNC.skipped);
        }
        const writer = new SaleSourceDealWriter(target.bitrix, target.portal);
        if (!writer.hasField) return dealSync(KPI_RECORD_DEAL_SYNC.skipped);
        try {
            const deal = pickSaleSourceDeal({
                candidates: await writer.findSaleDeals(kpi.facts.crm),
                before: change.before,
                eventDay: localDayOf(kpi.facts.eventDate),
            });
            if (!deal) return dealSync(KPI_RECORD_DEAL_SYNC.ambiguous);
            if (sameSaleSourceSet(deal.current, change.after)) {
                return dealSync(KPI_RECORD_DEAL_SYNC.same);
            }
            await writer.write(deal.id, change.after);
            await this.financeCache.resetMonth(domain, deal.closeMonth);
            return dealSync(KPI_RECORD_DEAL_SYNC.written, deal.id);
        } catch (error) {
            this.logger.warn(
                `[${domain}] источники продажи записи ${kpi.facts.elementId} ` +
                    `не записаны в сделку: ${(error as Error).message}`,
            );
            return dealSync(KPI_RECORD_DEAL_SYNC.failed);
        }
    }
}
