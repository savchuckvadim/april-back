import {
    Injectable,
    Logger,
    UnprocessableEntityException,
} from '@nestjs/common';
import { BitrixService, IBXDeal, IBXProductRowRow } from '@lib/bitrix';
import { PBXService } from '@lib/pbx';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type {
    DealSendDto,
    DealSendFieldDto,
    SkippedDealFieldDto,
} from '../dto/deal-send.dto';
import {
    buildDealCreateFields,
    DealCreateFields,
} from '../lib/deal-create-fields.util';
import { withoutRetiredDealFields } from '../lib/deal-retired-fields.util';
import { DealFieldResolverService } from './deal-field-resolver.service';
import { DealSendSupplyTextsService } from './deal-send-supply-texts.service';

/** Запрос на запись сделки без адреса: он один у обычной записи и у фоновой. */
export type DealSendSource = Omit<
    DealSendDto,
    'dealId' | 'target' | 'requestKey'
>;

/** Портал, с которым работает запрос. */
export interface DealSendPortal {
    bitrix: BitrixService;
    portalModel: PortalModel;
    resolver: DealFieldResolverService;
    /** Поля запроса вместе с текстами поставки. */
    sourceFields: DealSendFieldDto[];
}

/** Что записать в сделку: коды уже переведены в поля портала. */
export interface DealWritePlan {
    fields: Partial<IBXDeal>;
    /** undefined — строки сделки не трогаем. */
    productRows?: IBXProductRowRow[];
    skipped: SkippedDealFieldDto[];
}

/**
 * Готовит запись сделки: переводит коды полей и единицы строк по схеме
 * портала. В Битрикс не пишет, поэтому годится и обычной записи, и фоновому
 * созданию: всё, в чём портал может отказать, видно сразу в ответе.
 */
@Injectable()
export class DealSendPlanService {
    private readonly logger = new Logger(DealSendPlanService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly supplyTexts: DealSendSupplyTextsService,
    ) {}

    async open(source: DealSendSource): Promise<DealSendPortal> {
        const { bitrix, PortalModel: portalModel } = await this.pbx.init(
            source.domain,
        );
        return {
            bitrix,
            portalModel,
            resolver: new DealFieldResolverService(portalModel),
            // тексты поставки — с бэка по supplyCode; присланные поля сильнее
            sourceFields: await this.supplyTexts.enrich(
                source.fields,
                source.supplyCode,
                source.contractKind,
            ),
        };
    }

    /** Поля и строки сделки; нет схемы сделок — 422. */
    planDeal(source: DealSendSource, portal: DealSendPortal): DealWritePlan {
        // у маркетплейс-портала схема сделок пустая — иначе TypeError на deals[0]
        if (!portal.portalModel.getDeal()) {
            throw new UnprocessableEntityException(
                `На портале ${source.domain} нет pbx-схемы сделок — конструктор не может записать сделку`,
            );
        }
        // «Примечание», «Примечание 3» и состав комплекта в сделку больше не
        // пишутся: договор собирается из базы, а длинные тексты переполняли
        // строку сделки (см. DEAL_RETIRED_FIELDS).
        const { fields, skipped } = portal.resolver.resolve(
            withoutRetiredDealFields(portal.sourceFields),
        );
        if (skipped.length) {
            const details = skipped
                .map(item => `«${item.title}» ${item.code} (${item.reason})`)
                .join(', ');
            this.logger.warn(`${source.domain}: не записаны поля — ${details}`);
        }
        return {
            // компанию — при каждом сохранении, как Laravel (update_infoblocks):
            // браузерный addDeal её не ставил, и сделки оставались без компании
            fields: source.companyId
                ? { ...fields, COMPANY_ID: String(source.companyId) }
                : fields,
            productRows: this.planRows(source, portal),
            skipped,
        };
    }

    /** Поля новой сделки; нет воронки — 422. */
    planCreation(
        source: DealSendSource,
        portal: DealSendPortal,
        fields: Partial<IBXDeal>,
    ): DealCreateFields {
        const creation = buildDealCreateFields(
            source,
            portal.portalModel,
            fields,
        );
        if (creation.warnings.includes('stage_not_found')) {
            this.logger.warn(
                `${source.domain}: в воронке sales_base нет стадии «Документы» — сделка создаётся на первой стадии`,
            );
        }
        return creation;
    }

    /**
     * Пустой список строк — не трогаем строки сделки, как легаси (Laravel
     * выбрасывал пустые массивы): случайный [] стёр бы товары и сумму.
     */
    planRows(
        source: DealSendSource,
        { resolver }: DealSendPortal,
    ): IBXProductRowRow[] | undefined {
        return source.productRows?.length
            ? resolver.resolveProductRows(source.productRows)
            : undefined;
    }
}
