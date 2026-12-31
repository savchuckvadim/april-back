import { Injectable, Logger } from '@nestjs/common';
import { DocumentSupplyReportGenerateDto } from '../../dto/document-supply-report-generate.dto';
import { formatRu } from '@lib/shared/lib/date/format-ru';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { ClientTypeEnum } from '../../../document-generate/type/client.type';
import {
    readFieldText,
    readPbxCurrent,
    resolveClientTypeCode,
    toPbxEntries,
} from '../../lib/supply-report.util';
import {
    mergeSupplyReportSets,
    type SupplyReportMergedSets,
} from '../../lib/supply-report-merge.util';
import {
    buildSupplyReportSets,
    type SupplyReportComplectRow,
    type SupplyReportSetData,
} from '../../lib/supply-report-set.util';
import {
    ContractProviderStatePayload,
    SupplyReportContactPayload,
    SupplyReportFormPayloadItem,
} from '../../lib/supply-report-payload.type';
import { BxRqDto } from '../../../document-generate/dto/bx-rq/bx-rq.dto';
import {
    ADDRESS_RQ_ITEM_CODE,
    BANK_RQ_ITEM_CODE,
    BX_ADDRESS_TYPE,
    RQ_ITEM_CODE,
} from '../../../document-generate/type/bx-rq.type';
import { getErrorString } from '@lib/shared';
import type { ErCatalogPacket } from '../../../document-generate/lib/specification-er.util';

/** Куда в блоке реквизитов кладётся банковское поле. */
type BankRqSlot = 'bank' | 'rs' | 'ks' | 'bik' | 'other';

dayjs.extend(customParseFormat);
dayjs.extend(localizedFormat);

export interface SupplyReportTemplateData extends SupplyReportMergedSets {
    // Client data
    client_company_name: string;
    client_inn: string;
    client_company_registred_address: string;
    client_company_primary_address: string;

    // Contract data
    region: string;
    provider_fullname: string;
    bx_deal: string;

    // Dates
    contract_start: string;
    contract_end: string;
    present_period: string;

    // Contact person
    garant_client_assigned_name?: string;
    garant_client_assigned_phone?: string;
    email_garant?: string;

    // Client RQ (if withRq)
    client_rq?: string;

    /**
     * Наборы отчёта: варианты со своими товарами и наполнением. PDF печатает
     * их по отдельности, Word берёт те же данные из общих полей выше.
     */
    sets: SupplyReportSetData[];

    // Complects
    complects: SupplyReportComplectRow[];

    // Contacts
    contacts: Array<{
        contact_name: string;
        contact_post: string;
        contact_status: string;
        contact_phone: string;
        contact_comment: string;
    }>;

    // Company items
    companyItems: Record<string, string>;

    // Deal items
    dealItems: Record<string, string>;

    // Supply report items
    supplyReportItems: Record<string, string>;
}

@Injectable()
export class SupplyReportDataService {
    private readonly logger = new Logger(SupplyReportDataService.name);

    /**
     * Подготавливает все данные для шаблона отчета о поставке
     */
    prepareTemplateData(
        dto: DocumentSupplyReportGenerateDto,
        /** Пакеты ЭР каталога; без них печатаются одни названия пакетов. */
        erCatalog: readonly ErCatalogPacket[] = [],
    ): SupplyReportTemplateData {
        const {
            companyId,
            region,
            bxrq,
            contractProviderState,
            bxCompanyItems,
            bxDealItems,
            bxContacts,
            supplyReport,
            clientType,
        } = dto;

        // товары, договоры, итоги и наполнение: по набору на вариант
        const sets = buildSupplyReportSets(dto, erCatalog);

        // фронт шлёт clientType объектом SelectItem, ветка IS_BACK — строкой
        const clientTypeCode = resolveClientTypeCode(clientType);

        // Обрабатываем адреса и реквизиты клиента
        const { clientCompanyFullName, inn, registredString, primaryString } =
            this.processClientAddresses(bxrq, clientTypeCode);

        // Получаем данные провайдера
        const providerFullname = this.getProviderFullname(
            contractProviderState,
        );

        // Обрабатываем даты
        const datesData = this.processDates(bxDealItems);

        // Обрабатываем реквизиты клиента
        const clientRqData = this.getClientRQ(clientTypeCode, bxrq);

        // Обрабатываем контакты
        const contacts = this.processContacts(bxContacts);

        // Обрабатываем элементы компании
        const companyItems = this.processCompanyItems(bxCompanyItems);

        // Обрабатываем элементы сделки
        const dealItems = this.processDealItems(bxDealItems);

        // Обрабатываем элементы отчета о поставке
        const supplyReportItems = this.processSupplyReportItems(supplyReport);

        return {
            client_company_name: clientCompanyFullName,
            client_inn: inn,
            client_company_registred_address: registredString,
            client_company_primary_address: primaryString,
            region: region.title,
            provider_fullname: providerFullname,
            bx_deal: companyId,
            ...mergeSupplyReportSets(sets),
            contract_start: datesData.contract_start,
            contract_end: datesData.contract_end,
            present_period: datesData.present_period,
            garant_client_assigned_name: datesData.garant_client_assigned_name,
            garant_client_assigned_phone:
                datesData.garant_client_assigned_phone,
            email_garant: datesData.email_garant,
            client_rq: clientRqData,
            sets,
            complects: sets.flatMap(set => set.complects),
            contacts,
            companyItems,
            dealItems,
            supplyReportItems,
        };
    }

    /**
     * Обрабатывает адреса и реквизиты клиента
     */
    private processClientAddresses(
        bxrq: BxRqDto | undefined,
        clientType: ClientTypeEnum,
    ): {
        clientCompanyFullName: string;
        inn: string;
        registredString: string;
        primaryString: string;
    } {
        let registredString = '';
        let primaryString = '';
        let inn = '';
        let clientCompanyFullName = '';

        if (!bxrq) {
            return {
                clientCompanyFullName,
                inn,
                registredString,
                primaryString,
            };
        }

        // Обрабатываем адреса
        if (bxrq.address?.items) {
            for (const address of bxrq.address.items) {
                if (!address.fields) continue;

                let addressString = '';
                for (const field of address.fields) {
                    const value = readFieldText(field.value);
                    if (value) {
                        addressString += `${value}, `;
                    }
                }

                if (address.type_id === BX_ADDRESS_TYPE.REGISTERED) {
                    // Юридический адрес
                    registredString = addressString;
                } else if (address.type_id === BX_ADDRESS_TYPE.PRIMARY) {
                    // Фактический адрес
                    if (addressString) {
                        primaryString = `Фактический адрес: ${addressString}`;
                    }
                }
            }
        }

        // Обрабатываем поля реквизитов
        if (bxrq.fields) {
            for (const field of bxrq.fields) {
                const value = readFieldText(field.value);
                if (!value) continue;

                if (field.code === RQ_ITEM_CODE.INN) {
                    inn = value;
                } else if (
                    field.code === RQ_ITEM_CODE.FULLNAME &&
                    clientType !== ClientTypeEnum.FIZ
                ) {
                    clientCompanyFullName = value;
                } else if (
                    field.code === RQ_ITEM_CODE.PERSON_NAME &&
                    clientType === ClientTypeEnum.FIZ
                ) {
                    clientCompanyFullName = value;
                }
            }
        }

        return { clientCompanyFullName, inn, registredString, primaryString };
    }

    /**
     * Получает полное имя провайдера
     */
    private getProviderFullname(
        contractProviderState: ContractProviderStatePayload | undefined,
    ): string {
        return contractProviderState?.current?.rq?.fullname ?? '';
    }

    /**
     * Обрабатывает даты
     */
    private processDates(bxDealItems: unknown): {
        contract_start: string;
        contract_end: string;
        present_period: string;
        garant_client_assigned_name?: string;
        garant_client_assigned_phone?: string;
        email_garant?: string;
    } {
        let contract_start = '«____» _________________ 20__ г.';
        let contract_end = '«____» _________________ 20__ г.';
        let contract_present_start = '';
        let contract_present_end = '';
        let garant_client_assigned_name: string | undefined;
        let garant_client_assigned_phone: string | undefined;
        let email_garant: string | undefined;

        // фронт шлёт объект, ключованный кодом поля; массив с item.key тоже
        // поддерживаем — им пользуется ветка IS_BACK
        for (const [key, item] of toPbxEntries(bxDealItems)) {
            const value = readPbxCurrent(item);
            if (!value) {
                continue;
            }

            if (key === 'contract_start') {
                contract_start = this.formatDateForWord(
                    'contract_start',
                    value,
                );
            } else if (key === 'contract_end') {
                contract_end = this.formatDateForWord('contract_end', value);
            } else if (key === 'contract_present_start') {
                contract_present_start = this.formatDateForWord(
                    'contract_present_start',
                    value,
                );
            } else if (key === 'contract_present_end') {
                contract_present_end = this.formatDateForWord(
                    'contract_present_end',
                    value,
                );
            } else if (key === 'garant_client_assigned_name') {
                garant_client_assigned_name = `Контактное лицо по Гаранту: ${value}`;
            } else if (key === 'garant_client_assigned_phone') {
                garant_client_assigned_phone = ` ${value}`;
            } else if (key === 'garant_client_email') {
                email_garant = `Email для интернет версии: ${value}`;
            }
        }

        let present_period = '';
        if (contract_present_start && contract_present_end) {
            present_period = `Период в подарок с ${contract_present_start} по ${contract_present_end}`;
        }

        return {
            contract_start,
            contract_end,
            present_period,
            garant_client_assigned_name,
            garant_client_assigned_phone,
            email_garant,
        };
    }

    /**
     * Форматирует дату для Word документа
     */
    private formatDateForWord(code: string, date: string | number): string {
        try {
            const dateTime = dayjs(date);

            if (!dateTime.isValid()) {
                return String(date);
            }

            if (
                [
                    'first_pay_date',
                    'supply_date',
                    'sale_date',
                    'contract_start',
                    'contract_end',
                    'contract_present_start',
                    'contract_present_end',
                ].includes(code)
            ) {
                return formatRu(dateTime, 'D MMMM YYYY').toLowerCase() + ' г.';
            } else if (code === 'client_call_date') {
                const time = dateTime.format('HH:mm');
                if (time === '00:00') {
                    return formatRu(
                        dateTime.hour(8).minute(0),
                        'D MMMM YYYY HH:mm',
                    ).toLowerCase();
                }
                return formatRu(dateTime, 'D MMMM YYYY HH:mm').toLowerCase();
            }

            return String(date);
        } catch (error) {
            this.logger.warn(
                `Error formatting date for code ${code}: ${getErrorString(error)}`,
            );
            return String(date);
        }
    }

    /**
     * Блок реквизитов клиента одной строкой.
     * Порт `ContractController::getClientRQ` (Laravel, строка 3981).
     *
     * Переводы строк оставляем как `\n`: в docx их превращает в переносы сам
     * docxtemplater (`linebreaks: true`).
     */
    private getClientRQ(
        clientType: ClientTypeEnum,
        bxrq: BxRqDto | undefined,
    ): string {
        const EMPTY_NAME =
            '____________________________________________________';
        const EMPTY_SHORT = '___________________________';
        const EMPTY_ADDRESS = '_____________________________________________';
        const EMPTY_FIELD = '________________________________';

        let companyName = EMPTY_NAME;
        let inn = EMPTY_SHORT;
        let fizDocument = EMPTY_FIELD;
        let address = EMPTY_ADDRESS;
        let bank = EMPTY_FIELD;
        let rs = '_________________________________';
        let ks = '______________________________________';
        let bik = '_________________________________';
        let bankOther = '';
        let phone = '_________________________________';

        const isFiz = clientType === ClientTypeEnum.FIZ;

        for (const item of bxrq?.fields ?? []) {
            const value = readFieldText(item?.value);
            if (!value) {
                continue;
            }

            switch (item.code) {
                case RQ_ITEM_CODE.INN:
                    inn = value;
                    break;
                case RQ_ITEM_CODE.PHONE:
                    phone = value;
                    break;
                case RQ_ITEM_CODE.SHORTNAME:
                    if (!isFiz) {
                        companyName = value;
                    }
                    break;
                case RQ_ITEM_CODE.PERSON_NAME:
                    if (isFiz) {
                        companyName = value;
                    }
                    break;
                case RQ_ITEM_CODE.DOCUMENT:
                    if (isFiz) {
                        fizDocument = `${value} `;
                    }
                    break;
                case RQ_ITEM_CODE.DOCUMENT_SERIES:
                    if (isFiz) {
                        fizDocument += `Серия: ${value} `;
                    }
                    break;
                case RQ_ITEM_CODE.DOCUMENT_NUMBER:
                    if (isFiz) {
                        fizDocument += `Номер: ${value} `;
                    }
                    break;
                case RQ_ITEM_CODE.DOCUMENT_DATE:
                    if (isFiz) {
                        fizDocument += `Дата выдачи: ${value}`;
                    }
                    break;
                default:
                    break;
            }
        }

        const addressCodes: string[] = [
            ADDRESS_RQ_ITEM_CODE.ADDRESS_COUNTRY,
            ADDRESS_RQ_ITEM_CODE.ADDRESS_REGION,
            ADDRESS_RQ_ITEM_CODE.ADDRESS_CITY,
            ADDRESS_RQ_ITEM_CODE.ADDRESS_1,
            ADDRESS_RQ_ITEM_CODE.ADDRESS_2,
        ];

        for (const rqAddress of bxrq?.address?.items ?? []) {
            const parts: string[] = [];
            for (const code of addressCodes) {
                const field = (rqAddress?.fields ?? []).find(
                    item => String(item?.code) === code,
                );
                const value = readFieldText(field?.value);
                if (value) {
                    parts.push(value);
                }
            }

            // type_id из json приходит и числом, и строкой — сравниваем числа
            if (
                parts.length &&
                Number(rqAddress?.type_id) ===
                    Number(BX_ADDRESS_TYPE.REGISTERED)
            ) {
                address = parts.join(', ');
            }
        }

        // 'rs' / 'ks' / 'bik' — короткие коды легаси-конструктора,
        // bank_* — коды битрикса; реквизиты приходят и в той, и в другой форме
        const bankFieldByCode: Record<string, BankRqSlot> = {
            [BANK_RQ_ITEM_CODE.BANK_NAME]: 'bank',
            [BANK_RQ_ITEM_CODE.BANK_PC]: 'rs',
            rs: 'rs',
            [BANK_RQ_ITEM_CODE.BANK_KC]: 'ks',
            ks: 'ks',
            [BANK_RQ_ITEM_CODE.BANK_BIK]: 'bik',
            bik: 'bik',
            [BANK_RQ_ITEM_CODE.BANK_COMMENTS]: 'other',
        };

        const bankFields = bxrq?.bank?.items?.[0]?.fields ?? [];
        for (const item of bankFields) {
            const value = readFieldText(item?.value);
            if (!value) {
                continue;
            }

            switch (bankFieldByCode[String(item.code)]) {
                case 'bank':
                    bank = value;
                    break;
                case 'rs':
                    rs = value;
                    break;
                case 'ks':
                    ks = value;
                    break;
                case 'bik':
                    bik = value;
                    break;
                case 'other':
                    bankOther = value;
                    break;
                default:
                    break;
            }
        }

        const tail =
            `ИНН: ${inn}\n` +
            `Банк: ${bank}\n` +
            `Р/с: ${rs}\n` +
            `К/с: ${ks}\n` +
            (bik ? `БИК: ${bik}\n` : '') +
            (bankOther ? `${bankOther}\n` : '');

        if (isFiz) {
            return (
                `${companyName}\n\n` +
                `Документ: ${fizDocument}\n` +
                `ИНН: ${inn}\n` +
                `Адрес: ${address}\n` +
                `Телефон.: ${phone}\n` +
                `Банк: ${bank}\n` +
                `Р/с: ${rs}\n` +
                `К/с: ${ks}\n` +
                (bik ? `БИК: ${bik}\n` : '') +
                (bankOther ? `${bankOther}\n` : '')
            );
        }

        return (
            `${companyName}\n\n` +
            `Адрес: ${address}\n` +
            `Телефон.: ${phone}\n` +
            tail
        );
    }

    /**
     * Обрабатывает контакты
     */
    private processContacts(bxContacts: SupplyReportContactPayload[]): Array<{
        contact_name: string;
        contact_post: string;
        contact_status: string;
        contact_phone: string;
        contact_comment: string;
    }> {
        const contacts: Array<{
            contact_name: string;
            contact_post: string;
            contact_status: string;
            contact_phone: string;
            contact_comment: string;
        }> = [];

        for (const contactData of bxContacts) {
            const contactDataForTemplate = {
                contact_name: '',
                contact_post: '',
                contact_status: '',
                contact_phone: '',
                contact_comment: '',
            };

            const contact = contactData.contact;
            if (contact) {
                if (contact.NAME) {
                    contactDataForTemplate.contact_name = contact.NAME;
                }
                if (contact.POST) {
                    contactDataForTemplate.contact_post = contact.POST;
                }
                if (contact.COMMENTS) {
                    contactDataForTemplate.contact_comment = contact.COMMENTS;
                }
                if (contact.PHONE) {
                    for (const phone of contact.PHONE) {
                        // перенос строки ставим обычным \n: в docx его
                        // разворачивает docxtemplater (linebreaks: true),
                        // сырой XML <w:br/> он бы экранировал в текст
                        contactDataForTemplate.contact_phone += `${phone?.VALUE ?? ''}\n`;
                    }
                }
            }

            if (contactData.fields) {
                for (const field of contactData.fields) {
                    const code = field.field?.code ?? '';
                    const fieldTitle = field.field?.title ?? '';
                    const currentTitle = field.current?.title ?? '';

                    if (code === 'ork_is_most_user') {
                        if (field.current?.code?.includes('yes')) {
                            contactDataForTemplate.contact_name +=
                                '\n(Основной пользователь)';
                        }
                    } else if (
                        [
                            'contact_client_status',
                            'ork_contact_garant',
                            'ork_contact_concurent',
                            'ork_needs',
                        ].includes(code)
                    ) {
                        if (field.field && field.current) {
                            contactDataForTemplate.contact_status += `${fieldTitle}: `;
                            contactDataForTemplate.contact_status += `${currentTitle}\n`;
                        }
                    } else if (code === 'ork_call_frequency') {
                        if (field.field && field.current) {
                            // комментарий из карточки контакта и частота звонков
                            // стоят на разных строках, а не слитно
                            const comment =
                                contactDataForTemplate.contact_comment;
                            const separator =
                                comment && !comment.endsWith('\n') ? '\n' : '';
                            contactDataForTemplate.contact_comment += `${separator}${fieldTitle}: ${currentTitle}\n\n`;
                        }
                    }
                }
            }

            contacts.push(contactDataForTemplate);
        }

        return contacts;
    }

    /**
     * Обрабатывает элементы компании
     */
    private processCompanyItems(
        bxCompanyItems: unknown,
    ): Record<string, string> {
        const items: Record<string, string> = {};

        for (const [key, item] of toPbxEntries(bxCompanyItems)) {
            items[key] = readPbxCurrent(item);
        }

        return items;
    }

    /**
     * Обрабатывает элементы сделки
     */
    private processDealItems(bxDealItems: unknown): Record<string, string> {
        const items: Record<string, string> = {};

        const excludedKeys = [
            'garant_client_email',
            'contract_start',
            'contract_end',
            'contract_present_start',
            'contract_present_end',
            'garant_client_assigned_name',
            'garant_client_assigned_phone',
        ];

        for (const [key, item] of toPbxEntries(bxDealItems)) {
            if (excludedKeys.includes(key)) {
                continue;
            }

            const value = readPbxCurrent(item);
            items[key] = value ? this.formatDateForWord(key, value) + '\n' : '';
        }

        return items;
    }

    /**
     * Обрабатывает элементы отчета о поставке
     */
    private processSupplyReportItems(
        supplyReport: SupplyReportFormPayloadItem[],
    ): Record<string, string> {
        const items: Record<string, string> = {};

        for (const reportItem of supplyReport) {
            const code = reportItem.code ?? '';
            if (!code) {
                continue;
            }

            let value = '';

            if (
                reportItem.type !== 'select' &&
                reportItem.type !== 'enumeration'
            ) {
                value = readFieldText(reportItem.value);
            } else if (reportItem.value && reportItem.items) {
                // у select’а значение — объект {code}, подпись берём из items
                const selectedCode =
                    typeof reportItem.value === 'object'
                        ? reportItem.value.code
                        : String(reportItem.value);

                for (const item of reportItem.items) {
                    if (item.code === selectedCode) {
                        value = item.name ?? '';
                        break;
                    }
                }
            }

            items[code] = value
                ? this.formatDateForWord(code, value) + '\n'
                : '';
        }

        return items;
    }
}
