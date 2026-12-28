import { BitrixService, IBXItem } from '@/modules/bitrix';
import { Injectable } from '@nestjs/common';
import { ActSmart } from './act-smart.resolver';
import { CategorySmartActService } from './category-smart-act.service';
import { ActSmartFields } from './utils/act-smart-fields.util';

export interface ISmartActItemsByDealResult {
    items: IActSmartItemResult[];
    count: number;
}

/**
 * Роли стадий акта в жизненном цикле (порядок: new → planned → inwork → success; fail — терминальный отказ):
 * - new      — «Начало» (NEW);
 * - planned  — «Запланирован» (PREPARATION) — будущие месяцы договора;
 * - inwork   — «Выписан» (CLIENT) — текущий незавершённый месяц («в работе»);
 * - success  — «Сдан/Успех» (SEMANTICS=S) — прошедшие месяцы;
 * - fail     — «Отказ/Не состоялся» (FAIL).
 * Промежуточные ручные стадии («У клиента», «Оплачен») грубо попадают в planned, но переходы
 * считаются по реальному SORT стадии (см. SmartActService.ensureStageForward), поэтому назад не откатываются.
 */
export type TStageType = 'new' | 'planned' | 'inwork' | 'success' | 'fail';
export interface IActSmartItemResult {
    id?: number;
    stageType: TStageType;
    /** Сырой STATUS_ID стадии акта — нужен для ранжирования переходов по SORT. */
    stageId: string | null;
    from: string | null;
    to: string | null;
    quantity: number | null;
}

/** Акты сделки — с того же портала, что и сама сделка. */
@Injectable()
export class SmartActItemsService {
    constructor(
        private readonly categorySmartActService: CategorySmartActService,
    ) {}

    async getSmartActItemsByDeal(
        bitrix: BitrixService,
        { smart, fields }: ActSmart,
        dealId: number,
    ): Promise<ISmartActItemsByDealResult> {
        // listAll, а не list: crm.item.list отдаёт максимум 50 за страницу, поэтому для
        // длинных договоров (>50 месяцев) без пагинации видна только первая страница актов —
        // остальные акты считаются «отсутствующими» и пересоздаются дублями на каждом прогоне.
        const smartItems = await bitrix.item.listAll(
            smart.entityTypeId.toString(),
            {
                parentId2: dealId,
            },
        );

        return {
            items: smartItems.map(item =>
                this.getActSmartItemResult(item, fields),
            ),
            count: smartItems.length,
        };
    }

    private getActSmartItemResult(
        item: IBXItem,
        fields: ActSmartFields,
    ): IActSmartItemResult {
        const rawId = item.id;
        let id: number | undefined;
        if (rawId != null) {
            const n = typeof rawId === 'number' ? rawId : Number(rawId);
            id = Number.isFinite(n) ? n : undefined;
        }
        return {
            ...(id != null ? { id } : {}),
            stageType: this.getItemStageType(item),
            stageId: (item.stageId as string | null) ?? null,
            from: item[fields.from] as string | null,
            to: item[fields.to] as string | null,
            quantity: Number(item[fields.quantity]),
        };
    }

    private getItemStageType(item: IBXItem): TStageType {
        if (this.categorySmartActService.isNewStage(item)) {
            return 'new';
        }
        if (this.categorySmartActService.isSuccessStage(item)) {
            return 'success';
        }
        if (this.categorySmartActService.isFailStage(item)) {
            return 'fail';
        }
        if (this.categorySmartActService.isInWorkStage(item)) {
            return 'inwork';
        }
        // Запланирован + промежуточные ручные (У клиента, Оплачен) — для подсчётов это «planned»,
        // фактический переход определяется по SORT, а не по этому грубому типу.
        return 'planned';
    }
}
