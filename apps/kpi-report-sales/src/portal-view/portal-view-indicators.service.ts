import { Injectable } from '@nestjs/common';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBXService } from '@/modules/pbx';
import {
    EventTagTitlesReader,
    reportEventColumnsOfList,
    type ReportViewOptions,
} from '../report';
import { withCodeTitles } from './portal-view-breakdowns.util';
import { buildIndicatorCatalog } from './portal-view-indicators.util';
import { PortalViewReader } from './portal-view.reader';
import type {
    PortalViewIndicator,
    PortalViewOptions,
} from './portal-view.types';

/** Варианты блока подколонок: признаки и показатели, у которых они бывают. */
export type PortalViewBreakdownOptions = Pick<
    PortalViewOptions,
    'tags' | 'breakdownBases'
>;

/** Виды колонок, у которых бывают подколонки: действия и сводные. */
const BREAKDOWN_BASE_KINDS: ReadonlySet<string> = new Set(['action', 'sum']);

/**
 * «В коммерцию» известно: передано явно или разреза по типу клиента нет
 * (без разреза флаг на состав колонок не влияет — читать настройки незачем).
 */
const commerceMergeKnown = (switches: ReportViewOptions): boolean =>
    switches.clientTypeCommerceMerge !== undefined ||
    switches.clientTypeSplit?.length === 0;

/**
 * Каталог показателей портала: колонки событий из списка «KPI» (тот же
 * расчёт колонок, что у отчёта), бакеты звонков и колонки планов. Нужен
 * странице «Настройки отчёта» (что можно переименовать) и проверке ключей
 * своих названий при сохранении.
 *
 * Колонки «К исполнению», отдельные колонки звонка по решению (с колонкой
 * его плана), «Просрочено (задачи)» и подколонки признаков и типа клиента
 * есть в каталоге, только когда они включены на портале (настройки вида
 * отчёта) — иначе переименовывать нечего. Состав можно передать
 * (сохранение, где он меняется этим же запросом); не переданное читается
 * из настроек портала. Названия признаков — из каталога признаков.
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
        private readonly tagTitles: EventTagTitlesReader,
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

    /**
     * Признаки портала и коды колонок событий, у которых бывают подколонки
     * (действия и сводные — без «К исполнению» и самих подколонок). Состав
     * колонок — по виду портала (как у каталога показателей): при отдельных
     * колонках звонка по решению в выборе есть и они. Не переданное —
     * из настроек портала.
     */
    async breakdownOptions(
        domain: string,
        switches: ReportViewOptions = {},
    ): Promise<PortalViewBreakdownOptions> {
        const [{ PortalModel }, titles, options] = await Promise.all([
            this.pbx.init(domain),
            this.tagTitles.read(domain),
            this.withViewDefaults(domain, switches),
        ]);
        const kpiList = PortalModel.getListByCode(SALES_LIST_CODES.kpi);
        const bases = reportEventColumnsOfList(kpiList?.bitrixfields, options)
            .filter(column => BREAKDOWN_BASE_KINDS.has(column.kind ?? ''))
            .map(column => column.innerCode);
        return {
            tags: Object.entries(titles).map(([code, title]) => ({
                code,
                title,
            })),
            breakdownBases: [...new Set(bases)],
        };
    }

    /**
     * Переданное — как есть; недостающее — из настроек портала; названия
     * признаков подколонок — из каталога признаков.
     */
    private async resolveSwitches(
        domain: string,
        switches: ReportViewOptions,
    ): Promise<ReportViewOptions> {
        const merged = await this.withViewDefaults(domain, switches);
        if (!merged.tagColumns?.length) return merged;
        const titles = await this.tagTitles.read(domain);
        return {
            ...merged,
            tagColumns: merged.tagColumns.map(column => ({
                ...column,
                title: titles[column.tag] ?? column.tag,
            })),
        };
    }

    private async withViewDefaults(
        domain: string,
        switches: ReportViewOptions,
    ): Promise<ReportViewOptions> {
        if (
            switches.dueEnabled !== undefined &&
            switches.decisionCallsEnabled !== undefined &&
            switches.tasksOverdueEnabled !== undefined &&
            switches.tagColumns !== undefined &&
            switches.clientTypeSplit !== undefined &&
            commerceMergeKnown(switches) &&
            switches.takenToWorkEnabled !== undefined &&
            switches.sentToDecisionEnabled !== undefined &&
            switches.takenToWorkCommerceTypes !== undefined
        ) {
            return switches;
        }
        const view = await this.view.read(domain);
        return {
            dueEnabled: switches.dueEnabled ?? view.dueEnabled,
            decisionCallsEnabled:
                switches.decisionCallsEnabled ?? view.decisionCallsEnabled,
            tasksOverdueEnabled:
                switches.tasksOverdueEnabled ?? view.tasksOverdueEnabled,
            tagColumns: switches.tagColumns ?? withCodeTitles(view.tagColumns),
            clientTypeSplit: switches.clientTypeSplit ?? view.clientTypeSplit,
            // «Коммерция» не передана — из настроек портала.
            clientTypeCommerceMerge:
                switches.clientTypeCommerceMerge ??
                view.clientTypeCommerceMerge === true,
            takenToWorkEnabled:
                switches.takenToWorkEnabled ?? view.takenToWorkEnabled,
            sentToDecisionEnabled:
                switches.sentToDecisionEnabled ?? view.sentToDecisionEnabled,
            takenToWorkCommerceTypes:
                switches.takenToWorkCommerceTypes ??
                view.takenToWorkCommerceTypes,
        };
    }
}
