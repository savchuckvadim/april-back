import { Injectable, Logger } from '@nestjs/common';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixService, IBxRpaItem } from '@lib/bitrix';
import { toPositiveId } from '../../lib/init-supply-contacts';

@Injectable()
export class InitSupplyRpaCrmFieldsService {
    private readonly logger = new Logger(InitSupplyRpaCrmFieldsService.name);

    /**
     * Поля CRM заявки: компания, базовая сделка, менеджер ОП, контакты,
     * лиды компании, сервисное предложение.
     *
     * Менеджер ОС (`manager_os`) конструктор не заполняет: его назначают уже
     * в заявке, на него заводится следующая сделка. Поле в запрос не идёт,
     * поэтому при обновлении заявки назначенный менеджер ОС не стирается.
     */
    public async get(
        dto: InitSupplyDto,
        PortalModel: PortalModel,
        bitrix: BitrixService,
        /**
         * Полный список контактов клиента (форма ∪ сделка ∪ компания), его
         * собирает InitSupplyContactsService. Нет списка — только контакты
         * из формы, как было раньше.
         */
        contactIds?: readonly number[],
    ) {
        const companyFieldBitrixId = PortalModel.getRpaFieldBitrixIdByCode(
            'supply',
            'rpa_crm_company',
        );
        const baseDealFieldBitrixId = PortalModel.getRpaFieldBitrixIdByCode(
            'supply',
            'rpa_crm_base_deal',
        );
        const managerOpFieldBitrixId = PortalModel.getRpaFieldBitrixIdByCode(
            'supply',
            'manager_op',
        );
        const contactsFieldBitrixId = PortalModel.getRpaFieldBitrixIdByCode(
            'supply',
            'rpa_crm_contacts',
        );
        //TODO: добавить поле service_smart_id
        const serviceSmartIdFieldBitrixId =
            PortalModel.getRpaFieldBitrixIdByCode(
                'supply',
                'service_offer_smart',
            );
        const leadsFieldBitrixId = PortalModel.getRpaFieldBitrixIdByCode(
            'supply',
            'rpa_supply_lids',
        );
        // чтения независимы: ответственный сделки не удлиняет запуск
        const [leadIds, managerOpId] = await Promise.all([
            this.getCompanyLeadIds(dto, bitrix),
            this.getManagerOpId(dto, bitrix),
        ]);

        return {
            ...(leadsFieldBitrixId && leadIds.length
                ? { [`${leadsFieldBitrixId}`]: leadIds }
                : {}),
            [`${companyFieldBitrixId}`]: dto.companyId,
            [`${baseDealFieldBitrixId}`]: dto.dealId,
            [`${managerOpFieldBitrixId}`]: managerOpId,
            [`${contactsFieldBitrixId}`]: contactIds
                ? contactIds.map(id => String(id))
                : dto.bxContacts.map(contact => contact.ID),
            [`${serviceSmartIdFieldBitrixId}`]: dto.serviceSmartId,
        } as Partial<IBxRpaItem>;
    }

    /**
     * Менеджер ОП — ответственный сделки, из которой запущена заявка (и в
     * поставке, и в перезаключении). Сделки нет, у неё нет ответственного
     * или Битрикс её не отдал — тот, кто открыл конструктор, как раньше.
     */
    private async getManagerOpId(
        dto: InitSupplyDto,
        bitrix: BitrixService,
    ): Promise<number | null> {
        const dealId = toPositiveId(dto.dealId);
        if (!dealId) {
            return dto.userId;
        }
        try {
            const response = await bitrix.deal.get(dealId, [
                'ID',
                'ASSIGNED_BY_ID',
            ]);
            const assignedId = toPositiveId(response?.result?.ASSIGNED_BY_ID);
            if (assignedId) {
                return assignedId;
            }
            this.logger.warn(
                `${dto.domain}: у сделки ${dealId} нет ответственного, менеджер ОП заявки — открывший конструктор`,
            );
        } catch (error) {
            this.logger.warn(
                `${dto.domain}: ответственный сделки ${dealId} не прочитан, менеджер ОП заявки — открывший конструктор: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        return dto.userId;
    }

    /**
     * Лиды компании — в поле «Лиды поставки». Пустой список не отправляем,
     * чтобы не затирать то, что уже проставлено в заявке.
     */
    private async getCompanyLeadIds(
        dto: InitSupplyDto,
        bitrix: BitrixService,
    ): Promise<string[]> {
        if (!dto.companyId) {
            return [];
        }
        const leads = await bitrix.lead.all(
            { COMPANY_ID: String(dto.companyId) },
            ['ID'],
        );
        return leads.map(lead => String(lead.ID)).filter(Boolean);
    }
}
