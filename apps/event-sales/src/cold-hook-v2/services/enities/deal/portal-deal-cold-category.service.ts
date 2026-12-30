import { Logger } from '@nestjs/common';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    IPCategory,
    IStage,
} from '@lib/portal-lib/portal/interfaces/portal.interface';

/** Поля сделки, по которым решается «открыта ли» для холодного старта. */
export interface ColdOpenDealProbe {
    STAGE_ID?: unknown;
    CLOSED?: unknown;
}

/** Два фильтра чтения открытых сделок — см. openDealFilters. */
export interface ColdOpenDealFilters {
    /** Рабочие стадии нашей модели (прежний фильтр). */
    byStage: Record<string, unknown>;
    /** Все незакрытые сделки наших воронок — для стадий вне модели. */
    notClosed: Record<string, unknown>;
}

/**
 * Работает с данными Portal Deal из db
 *
 * возвращает нужные категории и стадии все или по кодам
 * не injectable вызывается через new, так как портал при разныхх вызовах может быть разным
 *
 *
 */

export class PortalDealColdCategoryService {
    private readonly logger = new Logger(PortalDealColdCategoryService.name);

    constructor(private readonly portal: PortalModel) {
        this.logger.log('Portal Deal Cold Category Service initialized');
    }

    public getTargetPDealCategories(): Record<string, IPCategory> {
        const portal = this.portal;
        const tmcCategory = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.tmc_base,
        );
        const baseCategory = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        const presentationCategory = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_presentation,
        );
        const xoCategory = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_xo,
        );
        const result: Record<string, IPCategory> = {};
        if (tmcCategory) {
            result[tmcCategory.code] = tmcCategory;
        }
        if (baseCategory) {
            result[baseCategory.code] = baseCategory;
        }
        if (presentationCategory) {
            result[presentationCategory.code] = presentationCategory;
        }
        if (xoCategory) {
            result[xoCategory.code] = xoCategory;
        }
        return result;
    }
    public getTargetDealStagesForClosePreCold(): string[] {
        const categories = this.getTargetPDealCategories();
        const stages: string[] = [];
        /*
         * Стадия НЕ рабочая — сделку на ней холодный старт не трогает.
         *
         * 'not_call' («Не Беспокоить», добавлена 15.09.2026): клиент прямо
         * просил не звонить. Без этой строки такая сделка считалась бы
         * открытой работой — ХО закрыл бы её и завёл новую, то есть позвонил
         * бы тому, кто звонить запретил.
         *
         * 'duplicate' («Дубль», sales_duplicate, добавлена 12.11.2026): финал
         * лишней сделки, «холодный старт её в работу не возвращает» (описание
         * стадии в pbx-deal-sales-base-stages.const). До 14.12.2026 код не
         * попадал под 'double' — ХО считал «Дубль» открытой работой.
         *
         * NB: 'not_ca' («Не ЦА») в список НЕ входит и сейчас — поведение
         * оставлено как было, менять его отдельным решением.
         */
        const isNotTargetStage = (code: string): boolean => {
            return (
                code.includes('fail') ||
                code.includes('noresult') ||
                code.includes('double') ||
                code.includes('duplicate') ||
                code.includes('not_call') ||
                code.includes('success')
            );
        };
        Object.values(categories).forEach((category: IPCategory) => {
            category.stages.forEach((stage: IStage) => {
                if (!isNotTargetStage(stage.code)) {
                    const stageBitrixId = `C${category.bitrixId}:${stage.bitrixId}`;
                    stages.push(stageBitrixId);
                }
            });
        });
        return stages;
    }

    /** bitrixId воронок холодного старта (ОП Основная, ХО, Презентации, ТМЦ). */
    public getTargetCategoryBitrixIds(): string[] {
        return Object.values(this.getTargetPDealCategories()).map(category =>
            String(category.bitrixId),
        );
    }

    /**
     * Фильтры чтения открытых сделок холодного старта: прежний — по рабочим
     * стадиям нашей модели, и второй — все незакрытые сделки наших воронок,
     * чтобы найти стадии, которых в модели нет. Что из прочитанного открыто,
     * решает {@link openForColdStartMatcher}. Рабочих стадий нет — null.
     */
    public openDealFilters(): ColdOpenDealFilters | null {
        const stages = this.getTargetDealStagesForClosePreCold();
        if (!stages.length) return null;
        return {
            byStage: { '=STAGE_ID': stages },
            notClosed: {
                CATEGORY_ID: this.getTargetCategoryBitrixIds(),
                CLOSED: 'N',
            },
        };
    }

    /**
     * «Открыта ли сделка для холодного старта» — по одному списку рабочих
     * стадий на окно. Стадия из списка — да (даже если Битрикс считает её
     * закрытой: так «Не ЦА» остаётся как было); стадия нашей модели вне списка
     * (успех, отказ, «Не состоялась», «Дубль», «Не беспокоить») — нет; стадия,
     * которой в модели нет вовсе, — по признаку Битрикса CLOSED. Воронку
     * проверяет фильтр чтения ({@link openDealFilters}).
     *
     * Зачем: на gsr 14.12.2026 ХО «с очищением» не видел «Прозвон»/«Дозвон»
     * автодозвона Манго и оставил 174 открытые основные у 100 компаний
     * (сопоставлять эти стадии мы не умеем и не будем — решение 12.11.2026).
     */
    public openForColdStartMatcher(): (deal: ColdOpenDealProbe) => boolean {
        const open = new Set(this.getTargetDealStagesForClosePreCold());
        const known = new Set<string>();
        Object.values(this.getTargetPDealCategories()).forEach(category =>
            category.stages.forEach(stage =>
                known.add(`C${category.bitrixId}:${stage.bitrixId}`),
            ),
        );
        return deal => {
            const stageId =
                typeof deal.STAGE_ID === 'string' ? deal.STAGE_ID : '';
            if (open.has(stageId)) return true;
            if (known.has(stageId)) return false;
            return deal.CLOSED !== 'Y';
        };
    }

    public getNoresultDealSageIdByCategoryBitrixId(categoryBitrixId: string) {
        const categories = this.portal.getDealCategories();
        const category = categories.find(c => c.bitrixId === categoryBitrixId);

        if (!category) {
            return undefined;
        }
        this.logger.log(` category ${category.title}`);

        const targetStage = category.stages.find(
            s => s.code.includes('double') || s.code.includes('noresult'),
        );

        if (!targetStage) {
            this.logger.error(
                `No target stage found for category ${categoryBitrixId}`,
            );
            return undefined;
        }

        const stageBitrixId = `C${category.bitrixId}:${targetStage?.bitrixId}`;
        this.logger.log(
            `Noresult stage for category ${categoryBitrixId}: ${stageBitrixId}`,
        );
        return stageBitrixId;
    }

    public getBaseCategory() {
        return this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
    }

    public getTmcCategory() {
        return this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.tmc_base,
        );
    }

    public getXoCategory() {
        return this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_xo,
        );
    }
}
