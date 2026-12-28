import type { BitrixService, IBXDeal } from '@lib/bitrix';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { SupplyDealFlowService } from '../../init-deal/services/supply-deal-flow.service';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import type { HandoverSteps } from './handover-steps';

/**
 * Одна передача: всё прочитанное до записи сервисной сделки. Живёт в рамках
 * запроса: внутри Битрикс и схема конкретного портала, держать их в синглтоне
 * нельзя.
 */
export interface HandoverContext {
    /** Тело запроса; компания и автор в нём уже из сделки и сессии. */
    readonly dto: DirectServiceDealDto;
    readonly bitrix: BitrixService;
    readonly portalModel: PortalModel;
    readonly supplyFlow: SupplyDealFlowService;
    readonly sourceDealId: number;
    readonly sourceDeal: IBXDeal;
    /** Компания исходной сделки; сделка без компании — null. */
    readonly companyId: number | null;
    /** Контакты формы, сделки и компании. */
    readonly contactIds: readonly number[];
    /** Рег. лист из окна; пусто — в компании остаётся текущий. */
    readonly registrationList: string;
    /** Id комплектов в АРМ из окна. */
    readonly armIds: readonly string[];
    /** Поле связи с продажей принимает только сделки: значение без префикса. */
    readonly isDealOnlyLink: boolean;
    readonly steps: HandoverSteps;
}

/** Записанная сервисная сделка. */
export interface HandoverTarget {
    readonly dealId: number;
    readonly action: 'created' | 'updated';
    /**
     * Сделку создал этот запрос, она ещё пустая. false: обновление или
     * продолжение оборванной передачи, варианты там уже могут лежать.
     */
    readonly isNew: boolean;
}
