import { OfferWordByTemplateGenerateDto } from '../dto/offer-word-generate-request.dto';

/**
 * Поля запроса, по которым собираются счета и подбирается их шаблон. Узкий
 * тип нужен, чтобы счета строили и Word-КП, и PDF-КП: у PDF-запроса нет
 * части полей Word-шаблона, а счёту они ни к чему.
 *
 * Шаблон подбирается по домену, поставщику (`providerId`), типу клиента
 * (`clientType`) и виду поставки (`supply.type`); явный `invoiceTemplateId`
 * сильнее подбора, пустой — «подобрать самому».
 */
export type InvoiceBuildRequest = Pick<
    OfferWordByTemplateGenerateDto,
    | 'domain'
    | 'userId'
    | 'providerId'
    | 'clientType'
    | 'supply'
    | 'recipient'
    | 'contractType'
    | 'contract'
    | 'sets'
    | 'invoice'
> &
    // для снимка счёта в журнале: менеджер и наполнение, если запрос их знает
    Partial<Pick<OfferWordByTemplateGenerateDto, 'manager' | 'complect'>> & {
        invoiceTemplateId?: string;
        /**
         * Вариант комплекта, по которому строится счёт: его знает тот, кто
         * раскладывает счета по договорам и вариантам. Идёт в метку счёта.
         */
        variantSmartId?: number | null;
        /**
         * Какие наборы для сравнения выставить (индексы в `sets.alternative`).
         * Не задано — все, как у КП. Задано — только эти, а индекс набора в
         * метке, журнале и номере остаётся исходным: набор «для сравнения 2»
         * не становится первым, если первый не выставлялся.
         */
        alternativeIndexes?: readonly number[];
    };
