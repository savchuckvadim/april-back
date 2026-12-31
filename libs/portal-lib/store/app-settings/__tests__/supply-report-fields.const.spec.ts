import {
    parseSupplyReportFieldCodes,
    splitSupplyReportRequired,
    SUPPLY_REPORT_COMPANY_OPTIONS,
    SUPPLY_REPORT_HIDEABLE_OPTIONS,
    SUPPLY_REPORT_REQUIRED_DEFAULT,
    SUPPLY_REPORT_REQUIRED_MODE_OPTIONS,
    SUPPLY_REPORT_REQUIRED_OPTIONS,
} from '../lib/supply-report-fields.const';
import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';

const COMPANY_CODES = [
    'op_client_type',
    'op_category',
    'op_client_status',
    'op_source_select',
    'op_concurents',
    'supply_information',
];

/**
 * Состав экрана «Отчёт о поставке»: имена ключей и коды полей читает фронт
 * (entities/app-settings). Дефолт обязан давать прежний экран, иначе порталы
 * без настройки увидели бы новые поля или закрытую кнопку.
 */
describe('поля отчёта о поставке', () => {
    const schema = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.konstructor];
    const defaults = getPortalAppDefaults(EnumPortalAppCode.konstructor);

    // пустой список админка сохраняет сбросом на значение по умолчанию,
    // поэтому у списков «показать» и «скрыть» оно тоже пустое
    it('ничего не задано: полей компании нет, ничего не скрыто, пустые поля кнопку не закрывают', () => {
        expect(defaults.supplyReportCompanyFields).toBe('');
        expect(defaults.supplyReportFieldsHidden).toBe('');
        expect(defaults.supplyReportRequiredMode).toBe('warn');
    });

    it('ничего не задано: обязательны те же поля, что и раньше', () => {
        expect(
            parseSupplyReportFieldCodes(defaults.supplyReportFieldsRequired),
        ).toEqual([
            'first_pay_date',
            'supply_date',
            'contract_start',
            'contract_end',
            'garant_client_assigned_name',
            'garant_client_assigned_phone',
            'garant_client_email',
            'sale_date',
            'client_call_date',
            'situation_comments',
            // действуют, когда портал покажет поля компании
            ...COMPANY_CODES,
        ]);
    });

    it('в админке это отметки и выбор из двух вариантов', () => {
        expect(schema.supplyReportCompanyFields).toMatchObject({
            isList: true,
            options: SUPPLY_REPORT_COMPANY_OPTIONS,
        });
        expect(schema.supplyReportFieldsHidden).toMatchObject({
            isList: true,
            options: SUPPLY_REPORT_HIDEABLE_OPTIONS,
        });
        expect(schema.supplyReportFieldsRequired).toMatchObject({
            isList: true,
            options: SUPPLY_REPORT_REQUIRED_OPTIONS,
        });
        expect(schema.supplyReportRequiredMode.options).toEqual(
            SUPPLY_REPORT_REQUIRED_MODE_OPTIONS,
        );
        expect(
            SUPPLY_REPORT_REQUIRED_MODE_OPTIONS.map(option => option.code),
        ).toEqual(['warn', 'block']);
    });

    it('коды не повторяются, обязательными делают только поля экрана', () => {
        const codes = [
            ...SUPPLY_REPORT_HIDEABLE_OPTIONS,
            ...SUPPLY_REPORT_COMPANY_OPTIONS,
        ].map(option => option.code);
        expect(new Set(codes).size).toBe(codes.length);
        const requirable = SUPPLY_REPORT_REQUIRED_OPTIONS.map(
            option => option.code,
        );
        expect(codes).toEqual(expect.arrayContaining(requirable));
        expect(requirable).toEqual(
            expect.arrayContaining(
                parseSupplyReportFieldCodes(SUPPLY_REPORT_REQUIRED_DEFAULT),
            ),
        );
    });

    it('поле с готовым ответом обязательным сделать нельзя', () => {
        const requirable = SUPPLY_REPORT_REQUIRED_OPTIONS.map(
            option => option.code,
        );
        for (const code of [
            'is_contract_done',
            'contract_result',
            'is_invoice_done',
            'invoice_result',
        ]) {
            expect(requirable).not.toContain(code);
        }
    });
});

describe('parseSupplyReportFieldCodes', () => {
    it('список через запятую без пробелов, пустых и повторов', () => {
        expect(
            parseSupplyReportFieldCodes(' sale_date, ,supply_date,sale_date '),
        ).toEqual(['sale_date', 'supply_date']);
        expect(parseSupplyReportFieldCodes('')).toEqual([]);
    });
});

describe('splitSupplyReportRequired', () => {
    it('отмеченные коды — обязательные, остальные управляемые — нет', () => {
        const { requiredCodes, optionalCodes } = splitSupplyReportRequired(
            'contract_number,unknown_code',
        );

        expect(requiredCodes).toEqual(['contract_number']);
        expect(optionalCodes).toContain('sale_date');
        expect(optionalCodes).not.toContain('contract_number');
        expect([...requiredCodes, ...optionalCodes]).toHaveLength(
            SUPPLY_REPORT_REQUIRED_OPTIONS.length,
        );
    });

    it('всё снято: обязательных полей нет', () => {
        expect(splitSupplyReportRequired('').requiredCodes).toEqual([]);
    });
});
