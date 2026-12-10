import { Injectable } from '@nestjs/common';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBXService } from '@/modules/pbx';
import { reportEventColumnsOfList, type ReportViewOptions } from '../report';
import { buildIndicatorCatalog } from './portal-view-indicators.util';
import { PortalViewReader } from './portal-view.reader';
import type { PortalViewIndicator } from './portal-view.types';

/**
 * Каталог показателей портала: колонки событий из списка «KPI» (тот же
 * расчёт колонок, что у отчёта), бакеты звонков и колонки планов. Нужен
 * странице «Настройки отчёта» (что можно переименовать) и проверке ключей
 * своих названий при сохранении.
 *
 * Колонки «К исполнению» и отдельные колонки звонка по решению (с колонкой
 * его плана) есть в каталоге, только когда они включены на портале
 * (настройки вида отчёта) — иначе переименовывать нечего. Флаги можно
 * передать (сохранение, где они меняются этим же запросом); не переданные
 * читаются из настроек портала.
 *
 * Портал без списка KPI или без полей действия и типа — событий нет,
 * звонки и планы со звонковым фактом остаются. Ошибка чтения портала не
 * глушится: проверять ключи без каталога нельзя. Инстанс Битрикса не
 * нужен и не хранится — только модель портала на вызов.
 */
@Injectable()
export class PortalViewIndicatorsService {
    constructor(
        private readonly pbx: PBXService,
        private readonly view: PortalViewReader,
    ) {}

    async forDomain(
        domain: string,
        switches: ReportViewOptions = {},
    ): Promise<PortalViewIndicator[]> {
        const [{ PortalModel }, options] = await Promise.all([
            this.pbx.init(domain),
            this.resolveSwitches(domain, switches),
        ]);
        const kpiList = PortalModel.getListByCode(SALES_LIST_CODES.kpi);
        return buildIndicatorCatalog(
            reportEventColumnsOfList(kpiList?.bitrixfields, options),
        );
    }

    /** Переданные флаги — как есть; недостающие — из настроек портала. */
    private async resolveSwitches(
        domain: string,
        switches: ReportViewOptions,
    ): Promise<ReportViewOptions> {
        if (
            switches.dueEnabled !== undefined &&
            switches.decisionCallsEnabled !== undefined
        ) {
            return switches;
        }
        const view = await this.view.read(domain);
        return {
            dueEnabled: switches.dueEnabled ?? view.dueEnabled,
            decisionCallsEnabled:
                switches.decisionCallsEnabled ?? view.decisionCallsEnabled,
        };
    }
}
