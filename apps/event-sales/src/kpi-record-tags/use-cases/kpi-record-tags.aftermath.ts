import { Injectable, Logger } from '@nestjs/common';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { SaleSourceDealWriter } from '../../event-report/services/sale-source/sale-source-deal.writer';
import { SaleSourceFinanceCacheService } from '../../event-report/services/sale-source/sale-source-finance-cache.service';
import {
    KPI_RECORD_LIST,
    KPI_RECORD_TAGS_ROLE,
    KPI_RECORD_TAGS_TEXT,
} from '../kpi-record-tags.const';
import type { KpiRecordTagsSaveDto } from '../dto/kpi-record-tags-request.dto';
import type { KpiRecordTagsSaveResponseDto } from '../dto/kpi-record-tags-response.dto';
import { sameCodeSet, saleSourcesOfTags } from '../lib/kpi-record-tags-merge';
import type { KpiRecordRow } from '../services/kpi-record.reader';
import type { KpiRecordWriteResult } from '../services/kpi-record.writer';
import { KpiRecordTagsJournalService } from '../services/kpi-record-tags-journal.service';
import { KpiRecordTagsStoreService } from '../services/kpi-record-tags-store.service';
import type { KpiRecordTagsTarget } from './kpi-record-tags-target.loader';

/** Месяц `YYYY-MM` (формат dayjs). */
const MONTH_FORMAT = 'YYYY-MM';

/** Источники продажи финала до и после правки (в порядке каталога). */
interface SaleSourceChange {
    readonly before: readonly string[];
    readonly after: readonly string[];
}

/**
 * Что делается после записи строк в Битрикс: хранилище показателей (сразу,
 * не ждём дочитку), поле основной сделки и кэш «Финансов» — если сменился
 * набор источников продажи, журнал правки и подсказка про «Пересчитать». Ни один
 * шаг не отменяет уже записанную правку: сбой — в журнал приложения.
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
        results: readonly KpiRecordWriteResult[],
    ): Promise<KpiRecordTagsSaveResponseDto> {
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
                  before: saleSourcesOfTags(kpi.facts.tags, target.catalog),
                  after: saleSourcesOfTags(kpiResult.tags, target.catalog),
              }
            : null;
        const saleSourceDealId =
            saleSource && !sameCodeSet(saleSource.before, saleSource.after)
                ? await this.syncDeal(dto.domain, target, kpi, saleSource.after)
                : null;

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
        });

        const partial = results.some(result => !result.written);
        return {
            kpiElementId: kpi.facts.elementId,
            historyElementId: history?.row.facts.elementId ?? null,
            uniqElementIds: uniq.map(result => result.row.facts.elementId),
            tags: [...kpiResult.tags],
            rows: results.map(result => ({
                list: result.row.listKind,
                elementId: result.row.facts.elementId,
                written: result.written,
                error: result.error,
            })),
            storeUpdated,
            saleSourceDealId,
            notice: partial
                ? KPI_RECORD_TAGS_TEXT.partial
                : await this.store.closedMonthNotice(
                      dto.domain,
                      eventMonth,
                      dateTime.now().toDayjs().format(MONTH_FORMAT),
                  ),
        };
    }

    /**
     * Сменился НАБОР источников финала «Продажа» — то же поле основной
     * сделки (коды через запятую, одним полем) и сброс месяца закрытия в
     * кэше «Финансов».
     */
    private async syncDeal(
        domain: string,
        target: KpiRecordTagsTarget,
        kpi: KpiRecordRow,
        codes: readonly string[],
    ): Promise<number | null> {
        const writer = new SaleSourceDealWriter(target.bitrix, target.portal);
        if (!writer.hasField) return null;
        try {
            const deal = await writer.findBaseDeal(kpi.facts.crm);
            if (!deal) return null;
            await writer.write(deal.id, codes);
            await this.financeCache.resetMonth(domain, deal.closeMonth);
            return deal.id;
        } catch (error) {
            this.logger.warn(
                `[${domain}] источник продажи записи ${kpi.facts.elementId} ` +
                    `не записан в сделку: ${(error as Error).message}`,
            );
            return null;
        }
    }
}
