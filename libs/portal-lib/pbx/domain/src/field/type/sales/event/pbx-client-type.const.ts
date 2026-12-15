/**
 * Коды пунктов поля «Тип Клиента» (`op_client_type` у сделки, компании и
 * лида). Тот же код пишет запись KPI на момент события (`client_type`), по
 * нему строится разрез отчёта по типу клиента. Строки руками не писать.
 */
export const PBX_CLIENT_TYPE_CODE = {
    /** Бюджетники. */
    state: 'state',
    /** Коммерческие. */
    commerc: 'commerc',
    /** ИП. */
    ip: 'ip',
    /** Физ лицо. */
    fiz: 'fiz',
    /** Адвокаты. */
    layer: 'layer',
} as const;
export type PbxClientTypeCode =
    (typeof PBX_CLIENT_TYPE_CODE)[keyof typeof PBX_CLIENT_TYPE_CODE];
