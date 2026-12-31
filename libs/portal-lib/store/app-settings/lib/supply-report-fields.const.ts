import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Состав экрана «Отчёт о поставке» конструктора (ключи `supply_report_*`
 * приложения konstructor): какие поля портал показывает и какие считает
 * обязательными. Коды — pbx-коды полей сделки и компании и коды формы
 * «Поставка» (document-supply-report/lib/supply-report-form). Экран рисует
 * фронт; обязательность полей формы применяет и сервер, когда её отдаёт.
 */

const GROUP_TITLE = {
    deal: 'Сделка',
    supply: 'Поставка',
    company: 'Компания',
} as const;

/** Поле экрана и то, как портал получает его без настройки. */
interface SupplyReportFieldDefinition {
    code: string;
    /** Название поля на экране. */
    title: string;
    group: keyof typeof GROUP_TITLE;
    /** Обязательно ли поле, пока портал ничего не задал. */
    isRequired: boolean;
    /** Ответ стоит всегда (Да / Нет), требовать его незачем. */
    isAlwaysFilled?: boolean;
}

/** Порядок — как на экране. */
const DEFINITIONS: readonly SupplyReportFieldDefinition[] = [
    {
        code: 'first_pay_date',
        title: 'Дата первой оплаты',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'supply_date',
        title: 'Дата поставки',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'contract_start',
        title: 'Действие договора с',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'contract_end',
        title: 'Действие договора по',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'contract_present_start',
        title: 'Период в подарок с',
        group: 'deal',
        isRequired: false,
    },
    {
        code: 'contract_present_end',
        title: 'Период в подарок по',
        group: 'deal',
        isRequired: false,
    },
    {
        code: 'garant_client_assigned_name',
        title: 'Ответственный за получение справочника',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'garant_client_assigned_phone',
        title: 'Телефон ответственного',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'garant_client_email',
        title: 'Email для интернет-версии',
        group: 'deal',
        isRequired: true,
    },
    {
        code: 'sale_date',
        title: 'Дата продажи',
        group: 'supply',
        isRequired: true,
    },
    {
        code: 'client_call_date',
        title: 'Клиент ждёт звонка от менеджера ОРК',
        group: 'supply',
        isRequired: true,
    },
    {
        code: 'is_contract_done',
        title: 'Создавался ли договор',
        group: 'supply',
        isRequired: false,
        isAlwaysFilled: true,
    },
    {
        code: 'contract_number',
        title: 'Дата и номер договора',
        group: 'supply',
        isRequired: false,
    },
    {
        code: 'current_contract',
        title: 'Файл текущего договора',
        group: 'supply',
        isRequired: false,
    },
    {
        code: 'contract_result',
        title: 'Судьба договора',
        group: 'supply',
        isRequired: false,
        isAlwaysFilled: true,
    },
    {
        code: 'is_invoice_done',
        title: 'Создавался ли счёт',
        group: 'supply',
        isRequired: false,
        isAlwaysFilled: true,
    },
    {
        code: 'invoice_number',
        title: 'Дата и номер счёта',
        group: 'supply',
        isRequired: false,
    },
    {
        code: 'current_invoice',
        title: 'Файл текущего счёта',
        group: 'supply',
        isRequired: false,
    },
    {
        code: 'invoice_result',
        title: 'Судьба счёта',
        group: 'supply',
        isRequired: false,
        isAlwaysFilled: true,
    },
    {
        code: 'situation_comments',
        title: 'Описание ситуации, примечания',
        group: 'supply',
        isRequired: true,
    },
    // поля компании портал включает сам; включил — они обязательны, как были
    // в прежнем конструкторе
    {
        code: 'op_client_type',
        title: 'Особенности оплаты клиентом счетов',
        group: 'company',
        isRequired: true,
    },
    {
        code: 'op_category',
        title: 'Финансы клиента',
        group: 'company',
        isRequired: true,
    },
    {
        code: 'op_client_status',
        title: 'Статус клиента',
        group: 'company',
        isRequired: true,
    },
    {
        code: 'op_source_select',
        title: 'Источник',
        group: 'company',
        isRequired: true,
    },
    {
        code: 'op_concurents',
        title: 'Конкуренты',
        group: 'company',
        isRequired: true,
    },
    {
        code: 'supply_information',
        title: 'Что известно',
        group: 'company',
        isRequired: true,
    },
];

const toOption = ({
    code,
    title,
    group,
}: SupplyReportFieldDefinition): PortalAppSettingOption => ({
    code,
    name: `${GROUP_TITLE[group]}: ${title}`,
});

const requirable = DEFINITIONS.filter(field => !field.isAlwaysFilled);

/** Поля сделки и формы «Поставка»: видны всем, портал может их скрыть. */
export const SUPPLY_REPORT_HIDEABLE_OPTIONS: readonly PortalAppSettingOption[] =
    DEFINITIONS.filter(field => field.group !== 'company').map(toOption);

/** Поля компании: на экране их нет, пока портал не включит. */
export const SUPPLY_REPORT_COMPANY_OPTIONS: readonly PortalAppSettingOption[] =
    DEFINITIONS.filter(field => field.group === 'company').map(
        ({ code, title }) => ({ code, name: title }),
    );

/** Поля, которые портал может сделать обязательными. */
export const SUPPLY_REPORT_REQUIRED_OPTIONS: readonly PortalAppSettingOption[] =
    requirable.map(toOption);

/** Обязательно без настройки: как было до её появления. */
export const SUPPLY_REPORT_REQUIRED_DEFAULT: string = requirable
    .filter(field => field.isRequired)
    .map(field => field.code)
    .join(',');

/** Что делать, когда обязательное поле пустое. */
export const SUPPLY_REPORT_REQUIRED_MODES = ['warn', 'block'] as const;
export type SupplyReportRequiredMode =
    (typeof SUPPLY_REPORT_REQUIRED_MODES)[number];

/** Прежнее поведение: отчёт формируется, пустые поля названы под кнопкой. */
export const SUPPLY_REPORT_REQUIRED_MODE_DEFAULT: SupplyReportRequiredMode =
    'warn';

/** Варианты строгости для админки. */
export const SUPPLY_REPORT_REQUIRED_MODE_OPTIONS = [
    { code: 'warn', name: 'Предупреждать: отчёт формируется, как было' },
    { code: 'block', name: 'Не пропускать: сначала заполнить поля' },
] as const satisfies readonly (PortalAppSettingOption & {
    code: SupplyReportRequiredMode;
})[];

/** Значение-список настройки → коды; пустые и повторы отбрасываются. */
export const parseSupplyReportFieldCodes = (value: string): string[] => [
    ...new Set(
        value
            .split(',')
            .map(code => code.trim())
            .filter(Boolean),
    ),
];

/** Обязательность полей по настройке портала: коды «да» и коды «нет». */
export interface SupplyReportRequiredCodes {
    requiredCodes: string[];
    optionalCodes: string[];
}

/**
 * Список обязательных полей → коды «да» и «нет» среди полей, которыми
 * настройка управляет. Остальные поля формы не названы ни там, ни там: их
 * обязательность остаётся прежней.
 */
export const splitSupplyReportRequired = (
    value: string,
): SupplyReportRequiredCodes => {
    const chosen = new Set(parseSupplyReportFieldCodes(value));
    const codes = requirable.map(field => field.code);
    return {
        requiredCodes: codes.filter(code => chosen.has(code)),
        optionalCodes: codes.filter(code => !chosen.has(code)),
    };
};
