import { Injectable, Logger } from '@nestjs/common';
import { BitrixService } from '@lib/bitrix';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import {
    ContactBindingItem,
    mergeSupplyContactIds,
    missingContactIds,
    nextContactSort,
    orderedBindingIds,
    toPositiveId,
    uniqueContactIds,
} from '../../lib/init-supply-contacts';

/**
 * Сколько контактов привязываем к сделке за один запуск. Привязки идут по
 * одной (порядок и основной контакт сделки не должны плыть), каждая стоит
 * запроса к порталу, поэтому у компании с сотнями контактов остальное
 * докладывается следующим запуском: привязка идемпотентна.
 */
export const MAX_CONTACT_LINKS_PER_RUN = 30;

export interface InitSupplyContactsResult {
    /** Полный список для поля `rpa_crm_contacts`: форма ∪ сделка ∪ компания. */
    contactIds: number[];
    /** Контакты, которые этот запуск привязал к сделке. */
    linked: number[];
    /** Что не удалось прочитать или привязать; пусто, если всё прошло. */
    warnings: string[];
}

const reasonOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Ответ contact.items.get: массив привязок, любой другой ответ — пустой набор. */
const bindingItemsOf = (result: unknown): ContactBindingItem[] =>
    Array.isArray(result) ? (result as ContactBindingItem[]) : [];

/**
 * Шаг «контакты компании → в сделку» заявки поставки.
 *
 * Контакты, которые есть только у компании, раньше терялись: поле RPA
 * получало лишь выбранных в форме, и сервисная сделка, которая берёт
 * контакты из RPA, их не видела. Теперь список для RPA собирается из формы,
 * сделки и компании, и недостающие в сделке контакты привязываются к ней.
 *
 * Привязка идёт методом `crm.deal.contact.add`: он добавляет ровно один
 * контакт и не трогает остальные привязки сделки. `crm.deal.contact.items.set`
 * заменяет весь набор: устаревший снимок (контакт, добавленный менеджером
 * между чтением и записью) молча слетел бы, и вместе с ним могли потеряться
 * основной контакт, роли и SORT. Новым контактам ставится SORT
 * после самого большого из уже привязанных, IS_PRIMARY не передаётся: основной
 * контакт сделки остаётся прежним.
 *
 * Сбои не поднимаются наружу: причина идёт в `warnings` и в лог, запуск
 * поставки продолжается с тем списком контактов, который удалось собрать.
 */
@Injectable()
export class InitSupplyContactsService {
    private readonly logger = new Logger(InitSupplyContactsService.name);

    async sync(
        dto: InitSupplyDto,
        bitrix: BitrixService,
    ): Promise<InitSupplyContactsResult> {
        const formIds = uniqueContactIds(
            Array.isArray(dto.bxContacts)
                ? dto.bxContacts.map(contact => contact?.ID)
                : [],
        );
        const warnings: string[] = [];
        try {
            return await this.collectAndLink(dto, bitrix, formIds, warnings);
        } catch (error) {
            return this.failed(dto, formIds, warnings, error);
        }
    }

    private async collectAndLink(
        dto: InitSupplyDto,
        bitrix: BitrixService,
        formIds: number[],
        warnings: string[],
    ): Promise<InitSupplyContactsResult> {
        const dealId = toPositiveId(dto.dealId);
        const companyId =
            toPositiveId(dto.companyId) ??
            (await this.readDealCompanyId(dto, bitrix, dealId, warnings));

        const dealItems = dealId
            ? await this.readDealItems(dto, bitrix, dealId, warnings)
            : null;
        const companyIds = companyId
            ? await this.readCompanyIds(dto, bitrix, companyId, warnings)
            : [];

        const dealIds = orderedBindingIds(dealItems);
        const contactIds = mergeSupplyContactIds({
            form: formIds,
            deal: dealIds,
            company: companyIds,
        });

        // без прочитанного набора сделки «недостающие» не определить
        const linked =
            dealId && dealItems
                ? await this.linkMissing(
                      dto,
                      bitrix,
                      dealId,
                      dealItems,
                      missingContactIds(contactIds, dealIds),
                      warnings,
                  )
                : [];
        return { contactIds, linked, warnings };
    }

    /** Сделка есть, компании в запросе нет: компания берётся из самой сделки. */
    private async readDealCompanyId(
        dto: InitSupplyDto,
        bitrix: BitrixService,
        dealId: number | null,
        warnings: string[],
    ): Promise<number | null> {
        if (!dealId) {
            return null;
        }
        try {
            const response = await bitrix.deal.get(dealId, [
                'ID',
                'COMPANY_ID',
            ]);
            return toPositiveId(response?.result?.COMPANY_ID);
        } catch (error) {
            this.warn(
                dto,
                warnings,
                `компания сделки ${dealId} не прочитана: ${reasonOf(error)}`,
            );
            return null;
        }
    }

    private async readDealItems(
        dto: InitSupplyDto,
        bitrix: BitrixService,
        dealId: number,
        warnings: string[],
    ): Promise<ContactBindingItem[] | null> {
        try {
            const response = await bitrix.deal.contactItemsGet(dealId);
            return bindingItemsOf(response?.result);
        } catch (error) {
            this.warn(
                dto,
                warnings,
                `контакты сделки ${dealId} не прочитаны, привязка пропущена: ${reasonOf(error)}`,
            );
            return null;
        }
    }

    private async readCompanyIds(
        dto: InitSupplyDto,
        bitrix: BitrixService,
        companyId: number,
        warnings: string[],
    ): Promise<number[]> {
        try {
            const response = await bitrix.company.contactItemsGet(companyId);
            return orderedBindingIds(bindingItemsOf(response?.result));
        } catch (error) {
            this.warn(
                dto,
                warnings,
                `контакты компании ${companyId} не прочитаны: ${reasonOf(error)}`,
            );
            return [];
        }
    }

    /** Привязывает по одному; сбой одного контакта остальные не останавливает. */
    private async linkMissing(
        dto: InitSupplyDto,
        bitrix: BitrixService,
        dealId: number,
        dealItems: readonly ContactBindingItem[],
        missing: readonly number[],
        warnings: string[],
    ): Promise<number[]> {
        const batch = missing.slice(0, MAX_CONTACT_LINKS_PER_RUN);
        const linked: number[] = [];
        const failed: string[] = [];
        for (const [position, contactId] of batch.entries()) {
            const sort = nextContactSort(dealItems, position);
            try {
                const response = await bitrix.deal.contactAdd(dealId, {
                    CONTACT_ID: contactId,
                    ...(sort === null ? {} : { SORT: sort }),
                });
                // false — контакт уже привязан (успели вручную), это не сбой
                if (response?.result !== false) {
                    linked.push(contactId);
                }
            } catch (error) {
                failed.push(`${contactId} (${reasonOf(error)})`);
            }
        }
        if (failed.length > 0) {
            this.warn(
                dto,
                warnings,
                `к сделке ${dealId} не привязаны контакты: ${failed.join(', ')}`,
            );
        }
        if (missing.length > batch.length) {
            this.warn(
                dto,
                warnings,
                `к сделке ${dealId} за один запуск привязано ${batch.length} контактов из ${missing.length}, остальные доберёт следующий запуск`,
            );
        }
        return linked;
    }

    private failed(
        dto: InitSupplyDto,
        formIds: number[],
        warnings: string[],
        error: unknown,
    ): InitSupplyContactsResult {
        this.warn(
            dto,
            warnings,
            `контакты клиента не собраны: ${reasonOf(error)}`,
        );
        return { contactIds: formIds, linked: [], warnings };
    }

    private warn(dto: InitSupplyDto, warnings: string[], text: string): void {
        this.logger.warn(`${dto.domain}: ${text}`);
        warnings.push(text[0].toUpperCase() + text.slice(1));
    }
}
