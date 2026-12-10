import { Injectable } from '@nestjs/common';
import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EventReportJournalEntry } from '@lib/event-report-flow';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import { EventReportContext } from '../services/context/event-report.context';
import { EventReportInitService } from '../services/init/event-report-init.service';
import { IEventReportInitContext } from '../services/init/event-report-init.types';
import { EventReportSettingsResolver } from '../services/settings/event-report-settings.resolver';
import { EventReportActingManagerService } from '../services/acting-manager/event-report-acting-manager.service';
import { resolveEventReportKpiSigns } from '../services/kpi-list/event-report-kpi-signs';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import { takeoverOptionsFor } from '../services/takeover/takeover.settings';
import { isTmcReport } from '../../event-report-tmc/lib/is-tmc-report';
import {
    resolveTmcDeal,
    toTmcInitContext,
} from '../../event-report-tmc/lib/tmc-init-context';

/** Контекст отчёта для «Дослать KPI» — прочитанный заново, строго. */
export interface KpiResendContext {
    bitrix: BitrixService;
    portal: PortalModel;
    ctx: EventReportContext;
    /** Сделки для сборщика строк — найденные, ничего не создаётся. */
    deals: DealFlowResult;
    /** Момент события отчёта — от него даты строк и поиск соседей. */
    eventAt: Date;
}

/**
 * Контекст сохранённого отчёта для «Дослать KPI»: тот же строгий init, что
 * у отчёта (сбой чтения карточек — EventReportBitrixError «чтение», ничего
 * не записано), тот же контекст и пометка руководителя — чтобы строки
 * совпали с теми, что записал бы отчёт.
 *
 * Отличия от отчёта: сделки не создаются — основная берётся из прочитанного
 * контекста (у ТМЦ — ТМЦ-сделка), даты строк — от момента, когда воркер
 * взял отчёт в работу, а не от «сейчас».
 *
 * Bitrix-инстанс живёт в возвращаемом контексте (не в `this`).
 */
@Injectable()
export class KpiResendContextLoader {
    constructor(
        private readonly pbx: PBXService,
        private readonly initService: EventReportInitService,
        private readonly settings: EventReportSettingsResolver,
        private readonly actingManager: EventReportActingManagerService,
    ) {}

    async load(entry: EventReportJournalEntry): Promise<KpiResendContext> {
        // Тело отчёта прошло валидацию при приёме и лежит в журнале как есть.
        const dto = entry.dto as unknown as EventSalesFlowDto;
        const { bitrix, PortalModel: portal } = await this.pbx.init(
            entry.domain,
        );
        const init = await this.readInit(dto, bitrix, portal);
        const eventAt = new Date(entry.outcome.startedAt ?? entry.receivedAt);
        const ctx = new EventReportContext(dto, portal, init, eventAt);
        // Пометка руководителя уходит в комментарий строки — как у отчёта.
        ctx.setActingManager(await this.actingManager.resolve(dto));
        // Признаки строк — те же, что записал бы отчёт (каталог портала
        // сейчас, тип клиента — из прочитанных заново сущностей).
        ctx.setKpiSigns(
            resolveEventReportKpiSigns(
                ctx,
                await this.settings.eventTags(entry.domain),
            ),
        );
        const baseDealId = ctx.currentBaseDeal?.ID;
        return {
            bitrix,
            portal,
            ctx,
            eventAt,
            deals: {
                baseDealId: baseDealId ? String(baseDealId) : null,
                newPlanPresDealId: null,
                newUnplannedPresDealId: null,
            },
        };
    }

    private async readInit(
        dto: EventSalesFlowDto,
        bitrix: BitrixService,
        portal: PortalModel,
    ): Promise<IEventReportInitContext> {
        if (isTmcReport(dto)) {
            const init = await this.initService.loadContext(
                dto,
                bitrix,
                portal,
            );
            return toTmcInitContext(init, resolveTmcDeal(init));
        }
        const takeover = await this.settings.takeoverSettings(dto.domain);
        return this.initService.loadContext(
            dto,
            bitrix,
            portal,
            takeoverOptionsFor(
                takeover,
                dto.takeoverConfirmed,
                Boolean(dto.report?.isNoCall),
            ),
        );
    }
}
