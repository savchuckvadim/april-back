/**
 * Коды полей RPA «Поставка», из которых собирается сервисная сделка.
 * Только коды — реальные `UF_RPA_{typeId}_*` резолвит PortalModel
 * (ai/rules/pbx-typing.md: никаких магических строк).
 */
export const INIT_DEAL_RPA_FIELD = {
    /** «Перезаключение?» — им пользователь и фильтрует поставки от перезаключений */
    isExtension: 'is_extension',
    company: 'rpa_crm_company',
    contacts: 'rpa_crm_contacts',
    baseDeal: 'rpa_crm_base_deal',
    managerOs: 'manager_os',
    managerEdu: 'manager_edu',
    serviceOfferSmart: 'service_offer_smart',
    contractEnd: 'contract_end',
    armClientId: 'rpa_arm_client_id',
    armComplectId: 'rpa_arm_complect_id',
    currentInvoice: 'current_invoice',
    currentSupply: 'current_suply',
    currentContract: 'current_contract',
    /**
     * «Отправлена в очередь» (дата-время). Ставит РОБОТ заявки перед вызовом
     * вебхука `supply/init-deal`, поэтому отметка есть, даже если сервер в
     * этот момент лежал. Пусто к старту джобы — ставит сам сервер.
     */
    queuedAt: 'rpa_init_deal_queued_at',
    /** «Сервисная сделка» (число) — id созданной сделки, пишет сервер сразу после crm.deal.add. */
    serviceDeal: 'rpa_service_deal_id',
    /** «Сделка заведена» (дата-время) — пишет сервер, когда прошли все шаги. */
    doneAt: 'rpa_init_deal_done_at',
} as const;

export type InitDealRpaFieldCode =
    (typeof INIT_DEAL_RPA_FIELD)[keyof typeof INIT_DEAL_RPA_FIELD];

/**
 * Поля подстраховки для установки на RPA «Поставка» (pbx-install,
 * `POST pbx-rpa-field-install/install-fields/` или строка листа `fields`
 * шаблона `install/general/rpa/supply/data.xlsx`). `bxFieldName` — суффикс
 * UF-имени: на портале поле станет `UF_RPA_<typeId>_<bxFieldName>`.
 *
 * «Сервисная сделка» — число, не crm-привязка: установщик RPA создаёт
 * crm-поле без привязки к сущностям, а в такое поле Bitrix молча не
 * сохраняет значения (см. bx-typed-entity-field-install.service).
 */
export const INIT_DEAL_MARKER_FIELDS = [
    {
        code: INIT_DEAL_RPA_FIELD.queuedAt,
        name: 'Отправлена в очередь',
        type: 'datetime',
        bxFieldName: 'RPA_INIT_DEAL_QUEUED_AT',
        order: 720,
    },
    {
        code: INIT_DEAL_RPA_FIELD.serviceDeal,
        name: 'Сервисная сделка',
        type: 'integer',
        bxFieldName: 'RPA_SERVICE_DEAL_ID',
        order: 721,
    },
    {
        code: INIT_DEAL_RPA_FIELD.doneAt,
        name: 'Сделка заведена',
        type: 'datetime',
        bxFieldName: 'RPA_INIT_DEAL_DONE_AT',
        order: 722,
    },
] as const;

/**
 * Коды полей сделки, которые сервисная сделка получает «с нуля»: файлы текущих
 * документов не переносятся из базовой сделки — по ним сервис работает заново.
 */
export const CLEARED_DEAL_FIELD_CODES = [
    'current_contract',
    'current_invoice',
    'current_suply',
] as const;
