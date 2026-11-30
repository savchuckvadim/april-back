import { Logger } from '@nestjs/common';
import { BitrixOwnerTypeId, type BitrixService } from '@lib/bitrix';
import type { IBXActivity } from '@lib/bitrix/domain/activity/interfaces/bx-activity.interface';
import {
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    CALL_REPORT_ENTITY_TYPE_NONE,
    type CallReportEntityType,
} from '@lib/call-lib';
import type { CallMissingOwner } from '@lib/call-lib/call-report/call-catch-up';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import type { CallScanClientCardMode } from '@lib/vendor-settings';
import {
    ClientCardDealFinder,
    type ClientCardMatch,
} from './client-card-deal.finder';

/** Почему звонок пропущен при определении владельца. */
export type CallScanSkipReason = 'nonDeal' | 'noAudio';

/** К чему привязывается разбор звонка. */
export type CallScanOwner =
    | {
          kind: 'owner';
          entityType: CallReportEntityType;
          /** Номер сделки, лида, компании или контакта; у «нет сущности» — 0. */
          ownerId: number;
          /** Дело звонка не у сделки и не у лида: звонок взят по настройке «все звонки». */
          viaClientCard: boolean;
          /** Из таких звонков — у скольких нашлась сделка для контекста. */
          resolvedDeal: boolean;
          /** К чему привязано дело звонка в Битриксе (для сверки). */
          ownerKind: CallMissingOwner;
      }
    | { kind: 'skip'; reason: CallScanSkipReason; ownerKind: CallMissingOwner };

/** К чему привязано дело: сделка, лид, контакт, компания, иначе смарт-процесс. */
export function ownerKindOf(activity: IBXActivity): CallMissingOwner {
    switch (Number(activity.OWNER_TYPE_ID)) {
        case Number(BitrixOwnerTypeId.DEAL):
            return 'deal';
        case Number(BitrixOwnerTypeId.LEAD):
            return 'lead';
        case Number(BitrixOwnerTypeId.CONTACT):
            return 'contact';
        case Number(BitrixOwnerTypeId.COMPANY):
            return 'company';
        default:
            return 'smart';
    }
}

/**
 * Чья сущность владеет звонком. Сделка и лид — как всегда. Остальное
 * (контакт, компания, смарт-процесс и т. п.): настройка «все звонки
 * сотрудников» выключена — пропуск «не сделка», ни одного запроса к
 * Битриксу; включена (поисковик есть) — звонок берётся ВСЕГДА, сделка
 * ищется только для контекста (ClientCardDealFinder): нашлась — звонок идёт
 * как звонок по ней; нет — по компании, иначе по контакту, иначе без
 * сущности (карточку «AI-анализ звонков» такой звонок не получает). Сбой
 * Битрикса при поиске — звонок берётся без сделки, предупреждение в журнал.
 * Пропуск — только «у дела нет записи» (поиск тогда не тратим).
 *
 * НЕ Injectable: создаётся на проход сканера, держит кэш поиска.
 */
export class CallScanOwnerResolver {
    private readonly logger = new Logger(CallScanOwnerResolver.name);

    constructor(
        private readonly domain: string,
        private readonly finder: ClientCardDealFinder | null,
    ) {}

    async resolve(
        activity: IBXActivity,
        activityId: number,
        callerUserId: number,
    ): Promise<CallScanOwner> {
        const ownerKind = ownerKindOf(activity);
        const ownerId = Number(activity.OWNER_ID);
        if (ownerKind === 'deal' || ownerKind === 'lead') {
            return {
                kind: 'owner',
                entityType:
                    ownerKind === 'deal'
                        ? CALL_REPORT_ENTITY_TYPE_DEAL
                        : CALL_REPORT_ENTITY_TYPE_LEAD,
                ownerId,
                viaClientCard: false,
                resolvedDeal: false,
                ownerKind,
            };
        }
        if (!this.finder) return { kind: 'skip', reason: 'nonDeal', ownerKind };
        // Запросы поиска дороже проверки записи — без записи не ищем.
        if (!activity.FILES?.length) {
            return { kind: 'skip', reason: 'noAudio', ownerKind };
        }
        const match = await this.matchOf(activity, activityId, callerUserId);
        return {
            kind: 'owner',
            ...ownerOfMatch(match),
            viaClientCard: true,
            ownerKind,
        };
    }

    /** Клиент и сделка звонка; сбой поиска — только сам владелец дела. */
    private async matchOf(
        activity: IBXActivity,
        activityId: number,
        callerUserId: number,
    ): Promise<ClientCardMatch> {
        try {
            return (
                (await this.finder?.find(activity, activityId, callerUserId)) ??
                bareMatch(activity)
            );
        } catch (error) {
            this.logger.warn(
                `Поиск сделки для звонка не из сделки и не из лида не удался (${this.domain}, дело ${activityId}): ${(error as Error).message} — звонок берётся без сделки`,
            );
            return bareMatch(activity);
        }
    }
}

/** Клиент по одному владельцу дела (поиск не нужен или не удался): сделки нет. */
function bareMatch(activity: IBXActivity): ClientCardMatch {
    const ownerKind = ownerKindOf(activity);
    const ownerId = Number(activity.OWNER_ID);
    return {
        dealId: null,
        companyId: ownerKind === 'company' ? ownerId : null,
        contactId: ownerKind === 'contact' ? ownerId : null,
    };
}

/** Сущность разбора по найденному: сделка, иначе компания, иначе контакт, иначе нет. */
function ownerOfMatch(match: ClientCardMatch): {
    entityType: CallReportEntityType;
    ownerId: number;
    resolvedDeal: boolean;
} {
    if (match.dealId !== null) {
        return {
            entityType: CALL_REPORT_ENTITY_TYPE_DEAL,
            ownerId: match.dealId,
            resolvedDeal: true,
        };
    }
    if (match.companyId !== null) {
        return {
            entityType: CALL_REPORT_ENTITY_TYPE_COMPANY,
            ownerId: match.companyId,
            resolvedDeal: false,
        };
    }
    if (match.contactId !== null) {
        return {
            entityType: CALL_REPORT_ENTITY_TYPE_CONTACT,
            ownerId: match.contactId,
            resolvedDeal: false,
        };
    }
    return {
        entityType: CALL_REPORT_ENTITY_TYPE_NONE,
        ownerId: 0,
        resolvedDeal: false,
    };
}

/** Что нужно, чтобы собрать поисковик на проход. */
export interface ClientCardFinderSetup {
    domain: string;
    mode: CallScanClientCardMode;
    bitrix: BitrixService;
    portal: Pick<PortalModel, 'getDealCategoryByCode'> | undefined;
}

/**
 * Поисковик клиента и сделки на проход сканера; null — режим «все звонки»
 * выключен. На портале нет воронки «ОП Основная» — поисковик без поиска
 * сделок (звонки берутся по компании и контакту), в журнал — предупреждение.
 */
export function createClientCardDealFinder(
    setup: ClientCardFinderSetup,
): ClientCardDealFinder | null {
    if (setup.mode !== 'on') return null;
    const category = setup.portal?.getDealCategoryByCode(
        PbxDealCategoryCodeEnum.sales_base,
    );
    if (!category?.bitrixId) {
        new Logger(CallScanOwnerResolver.name).warn(
            `На портале ${setup.domain} не найдена воронка «ОП Основная» — сделка для контекста звонка не ищется, звонки берутся по компании и контакту`,
        );
        return new ClientCardDealFinder(setup.bitrix, null);
    }
    return new ClientCardDealFinder(setup.bitrix, category.bitrixId);
}
