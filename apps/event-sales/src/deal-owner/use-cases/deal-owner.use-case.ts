import { Injectable, NotFoundException } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { EnumLeadRequestFieldCode } from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-lead-request.enum';
import {
    AlignDealOwnerRequestDto,
    DealOwnerAlignResultDto,
} from '../dto/deal-owner.dto';
import {
    DealOwnerAlignService,
    IDealOwnerAlignFields,
} from '../services/deal-owner-align.service';
import { OpenCardOnceGuard } from '../../shared/open-card-once';
import { dealLeadLinkKeys } from '../../cold-hook-v2/lib/deal-link-fields';
import { managerOpName } from '../../shared/lead-request/manager-op.util';

/**
 * Компания, контакты и лиды заявки за ответственным сделки — при открытии
 * своей сделки в «Звонках». Доменная работа — в `DealOwnerAlignService`;
 * здесь инстанс Битрикса по домену и UF-имена полей из слепка портала.
 * `this.bitrix` в поле НЕ хранится (CLAUDE.md).
 */
@Injectable()
export class DealOwnerUseCase {
    constructor(
        private readonly pbx: PBXService,
        private readonly once: OpenCardOnceGuard,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    /**
     * Недавно выравнивали для этого сотрудника — не повторяем; отметка
     * после успеха (в том числе когда выравнивать было нечего).
     */
    async align(
        dealId: number,
        dto: AlignDealOwnerRequestDto,
    ): Promise<DealOwnerAlignResultDto> {
        const scope = {
            action: 'deal-owner-align' as const,
            domain: dto.domain,
            dealId,
            userId: dto.userId,
        };
        if (await this.once.isRecent(scope)) {
            return {
                responsibleId: null,
                skipped: 'recent',
                companyMoved: false,
                contactsMoved: 0,
                leadsMoved: 0,
                warnings: [],
            };
        }
        const { bitrix, PortalModel: portal } = await this.pbx.init(dto.domain);
        const alignClient = await this.alignClientEnabled(dto.domain);
        const result = await new DealOwnerAlignService(bitrix, dto.domain, {
            ...this.fieldsOf(portal),
            alignClient,
        }).align(dealId, dto.userId);
        if (!result) {
            throw new NotFoundException(`Сделка ${dealId} не найдена`);
        }
        await this.once.remember(scope);
        return result;
    }

    /**
     * Компания и контакты переходят к открывшему свою сделку — настройка
     * report_takeover_align_on_open (вкл по умолчанию; выключают там, где у
     * компании сделки разных отделов, alfacentr 14.12.2026). Настройки
     * недоступны — компанию НЕ трогаем: лишний перевод хуже пропущенного.
     */
    private async alignClientEnabled(domain: string): Promise<boolean> {
        try {
            const settings = (await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            )) as Record<string, unknown>;
            return settings.reportTakeoverAlignOnOpen !== false;
        } catch {
            return false;
        }
    }

    /** UF-имена полей лидов и связей из слепка портала; нет поля — null. */
    private fieldsOf(
        portal: PortalModel,
    ): Omit<IDealOwnerAlignFields, 'alignClient'> {
        const assignedAt = portal.getEntityFieldByCode(
            'lead',
            EnumLeadRequestFieldCode.op_lead_assigned_at,
        );
        return {
            dealLeadLinks: dealLeadLinkKeys(portal),
            leadManagerOp: managerOpName(portal, 'lead'),
            leadAssignedAt: assignedAt
                ? portal.getFieldBitrixId(assignedAt)
                : null,
            timezone: portal.getTimezone(),
            tmcCategoryId:
                Number(
                    portal.getDealCategoryByCode(
                        PbxDealCategoryCodeEnum.tmc_base,
                    )?.bitrixId,
                ) || null,
        };
    }
}
