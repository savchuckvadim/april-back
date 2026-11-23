import { RqEntity } from '@lib/portal-lib/konstructor/provider';
import { Product } from '../../../document-generate/product-rows/product-row.service';
import type { ContractTemplateCapabilities } from '../lib/template-capabilities.util';

/** Ответ `POST contract/template-capabilities`: шаблон и циклы, которые он печатает. */
export type ContractTemplateCapabilitiesResult = {
    /** id строки шаблона в справочнике шаблонов договоров */
    templateId: string;
} & ContractTemplateCapabilities;

/**
 * Ответ генерации договора.
 *
 * `link`, `file` и `document` — одна и та же ссылка под тремя именами:
 * фронт типизирует ответ как `{link, file, document}`, а init-supply берёт
 * именно `file`. До этой задачи отдавались только `link`/`documentName`,
 * поэтому `file` у вызывающего был `undefined`.
 *
 * `data` и `provider` ОСТАВЛЕНЫ намеренно, хотя `provider` — это полный
 * `RqEntity` (включая банк/бик/рс/кс). Grep по обоим репозиториям
 * (april-next/back и front/konstructor) явных читателей этих полей не нашёл,
 * но ручка `POST contract/generate` публичная и ответ не прикрыт
 * DTO-сериализацией, поэтому доказать по коду, что их не читает внешний
 * потребитель, нельзя. Сужение ответа — отдельное решение с заказчиком,
 * а не побочный эффект включения резолвера шаблонов.
 */
export type ContractGenerateResult = {
    link: string;
    /** Та же ссылка; её читает init-supply. */
    file: string;
    /** Та же ссылка; под этим именем её типизирует фронт. */
    document: string;
    documentName: string;
    data: ContractGenerateTemplateProps;
    provider: RqEntity;
    /** Файл на Диске Битрикса (папка сделки / «Договоры»); null — не загрузился */
    bitrixLink: string | null;
    savedToDisk: boolean;
};

/** Строка товара договора: у строки есть номер спецификации, к которой она относится. */
export type ContractProductRow = Product & {
    /** Номер спецификации (1, 2, …); у договора без вариантов — 1 */
    specification_number: number;
};

/** Блок спецификации одного Гаранта набора (цикл `{#garants}`). */
export type ContractGarantData = {
    /** Номер Гаранта внутри спецификации: 1, 2, … */
    garant_number: number;
    /** Название Гаранта (комплекта) */
    complect_name: string;
    /** Информационные блоки наполнения Гаранта */
    infoblocks: string;
    legal_techs: string;
    /** Другие сервисы наполнения Гаранта */
    specification_services: string;
    /** «Правовая поддержка: …» из наполнения Гаранта */
    specification_pk: string;
    /** Вид размещения Гаранта */
    supply_contract: string;
    /** Примечание к виду размещения */
    supply_comment_1: string;
    /** Число доступов (логинов и паролей) */
    logins_quantity: string;
};

/** Блок Гаранта с номером спецификации, в которой он печатается. */
export type ContractGarantItem = ContractGarantData & {
    specification_number: number;
};

/**
 * Поля одного набора строк договора: так их считает каждая спецификация.
 * У договора без вариантов они же лежат в корне данных под теми же именами.
 */
export type ContractSpecificationScope = {
    complect_name: string;
    specification_pk: string;
    specification_pk_comment: string;
    specification_dway: string;
    specification_dway_comment: string;
    specification_email_comment: string;
    specification_complect_name: string;
    specification_complect_name_comment: string;
    infoblocksLeft: string[];
    infoblocksRight: string[];
    supply_contract: string;
    supply_comment_1: string;
    logins_quantity: string;
    /** Поля эталонов (etalon/{тип}/{поставка}/{state|commerc}): текстом, без циклов */
    infoblocks: string;
    legal_techs: string;
    specification_services: string;
    specification_pk_comment1: string;
    specification_distributive: string;
    specification_distributive_comment: string;
    /** Срок действия лицензии, количество лицензий */
    lic_long: string;
    contract_internet_email: string;
    contract_total_sum: string;
    contract_total_sum_string: string;
    /** Срок договора прописью: «12 месяцев» */
    total_quantity_string: string;

    /** Строка товара главной строки: шаблон печатает её вне цикла products */
    productNumber: string;
    productName: string;
    productQuantity: string;
    /** Короткая единица: «мес.» у сервисного договора, «шт.» у остальных */
    productMeasure: string;
    /** Длинная мера портала («Лицензия 6 месяцев») для подписи; пусто, когда подпись не нужна */
    productMeasureCaption: string;
    productPrice: string;
    productSum: string;
    products: ContractProductRow[];
    total_month_sum: string;
    total_month_sum_string: string;
    /** Всего месяцев действия договора */
    total_quantity: string;
    /** Короткая единица: «мес.» у сервисного договора, «шт.» у остальных */
    total_measure: string;
    /** Длинная мера портала для подписи; пусто, когда подпись не нужна */
    total_measure_caption: string;
    total_prepayment_sum: string;
    total_prepayment_sum_string: string;
    total_prepayment_quantity_string: string;
};

/** Одна спецификация договора (цикл `{#specifications}`). */
export type ContractSpecificationData = ContractSpecificationScope & {
    /** Номер спецификации: 1, 2, … */
    specification_number: number;
    /** Название варианта комплекта; у договора без вариантов пусто */
    specification_title: string;
    /** Блоки по Гарантам; никогда не пуст */
    garants: ContractGarantItem[];
};

export type ContractGenerateTemplateProps = ContractSpecificationScope & {
    contract_number: string;
    contract_date: string;
    header: string;
    contract_start: string;
    contract_end: string;
    we_role: string;
    we_role_case: string;
    /** Реквизиты поставщика, по строке на реквизит */
    we_rq: string;
    we_direct_position: string;
    we_direct_fio: string;
    client_role: string;
    client_role_case: string;
    /** Реквизиты клиента, по строке на реквизит */
    client_rq: string;
    client_direct_position: string;
    client_direct_fio: string;
    /** «г. Москва» из юридического адреса поставщика */
    contract_city: string;
    /** Фактический адрес клиента — место оказания услуг */
    client_adress: string;
    contract_pay_date: string;
    /** Ответственный за получение справочника (поле сделки) */
    client_assigned_fio: string;
    /** Email для интернет-версии (поле сделки) */
    garant_client_email: string;
    /** Спецификации договора: по одной на вариант; без вариантов ровно одна. Никогда не пуст */
    specifications: ContractSpecificationData[];
    specifications_count: number;
    /** Две спецификации и больше: договор «все варианты одним договором» */
    is_multi_specification: boolean;
    /** Блоки Гарантов всех спецификаций подряд; у каждого есть specification_number */
    garants: ContractGarantItem[];
};
