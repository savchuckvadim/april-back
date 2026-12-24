import {
    describeLiveFieldType,
    isImportFieldCompatible,
    LiveCompanyFields,
    liveFieldTitle,
    parseCompanyLiveFields,
} from '../company-live-field';
import {
    buildImportFieldReport,
    buildImportFieldReportRow,
    IMPORT_FIELD_STATUS,
    ImportFieldReportInput,
    ImportModelFieldName,
    portalModelFieldName,
} from '../import-field-report';

const str = (formLabel: string, isMultiple = false) => ({
    type: 'string',
    isMultiple,
    formLabel,
});

/** Модель портала: код → UF-имя (как PortalModel после установки). */
const model =
    (
        company: Record<string, string>,
        contact: Record<string, string> = {},
    ): ImportModelFieldName =>
    (entity, code) =>
        (entity === 'contact' ? contact : company)[code] ?? null;

/** Живые поля портала: компании и, если нужно, контакта. */
const portalLive = (
    company: LiveCompanyFields,
    contact: LiveCompanyFields = {},
) => ({ company, contact });

const input = (
    over: Partial<ImportFieldReportInput> = {},
): ImportFieldReportInput => ({
    override: {},
    live: portalLive({}),
    modelFieldName: model({}),
    ...over,
});

describe('совместимость полей', () => {
    it('тип и множественность должны совпасть', () => {
        expect(isImportFieldCompatible('string', str('A'))).toBe(true);
        expect(isImportFieldCompatible('string', str('A', true))).toBe(false);
        expect(isImportFieldCompatible('stringMultiple', str('A', true))).toBe(
            true,
        );
        expect(
            isImportFieldCompatible('enumerationMultiple', {
                type: 'enumeration',
                isMultiple: true,
            }),
        ).toBe(true);
        expect(isImportFieldCompatible('money', str('A'))).toBe(false);
    });

    it('описание типа и название поля', () => {
        expect(
            describeLiveFieldType({ type: 'enumeration', isMultiple: true }),
        ).toBe('enumeration, множественное');
        expect(liveFieldTitle('UF_CRM_1', { title: 'UF_CRM_1' })).toBe(
            'UF_CRM_1',
        );
        expect(
            liveFieldTitle('UF_CRM_1', {
                formLabel: ' Регион ',
                title: 'UF_CRM_1',
            }),
        ).toBe('Регион');
        expect(liveFieldTitle('UF_CRM_1', {})).toBe('UF_CRM_1');
    });

    it('кривой ответ crm.company.fields — пусто', () => {
        expect(parseCompanyLiveFields(null)).toEqual({});
        expect(parseCompanyLiveFields({ result: [] })).toEqual({});
        expect(parseCompanyLiveFields({ result: { A: {} } })).toEqual({
            A: {},
        });
    });
});

describe('buildImportFieldReportRow — статусы', () => {
    it('our_installed: наше поле в модели и на портале, подходит', () => {
        const row = buildImportFieldReportRow(
            'region',
            input({
                live: portalLive({ UF_CRM_OP_IMPORT_REGION: str('Регион') }),
                modelFieldName: model({
                    op_import_region: 'UF_CRM_OP_IMPORT_REGION',
                }),
            }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.our_installed);
        expect(row.ownField).toMatchObject({
            installed: true,
            onPortal: true,
            inPortalModel: true,
        });
        expect(row.problem).toBeNull();
        expect(row.canInstall).toBe(false);
    });

    it('missing: нашего поля нет — можно установить', () => {
        const row = buildImportFieldReportRow('amount', input());
        expect(row.status).toBe(IMPORT_FIELD_STATUS.missing);
        expect(row.ownField).toMatchObject({
            fieldName: 'UF_CRM_OP_IMPORT_AMOUNT',
            onPortal: false,
            installed: false,
        });
        expect(row.canInstall).toBe(true);
        expect(row.problem).toMatch(/не установлено/);
    });

    it('missing: поле на портале есть, но не в модели — переустановить', () => {
        const row = buildImportFieldReportRow(
            'region',
            input({
                live: portalLive({ UF_CRM_OP_IMPORT_REGION: str('Регион') }),
            }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.missing);
        expect(row.canInstall).toBe(true);
        expect(row.problem).toMatch(/модель портала/);
    });

    it('missing: поле с нашим именем другого типа — ставить нельзя', () => {
        const row = buildImportFieldReportRow(
            'amount',
            input({
                live: portalLive({ UF_CRM_OP_IMPORT_AMOUNT: str('Сумма') }),
            }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.missing);
        expect(row.canInstall).toBe(false);
        expect(row.problem).toMatch(/другого типа \(string\)/);
    });

    it('missing без своего поля: «Название списка» в список — только сопоставление', () => {
        const row = buildImportFieldReportRow('listNameList', input());
        expect(row.status).toBe(IMPORT_FIELD_STATUS.missing);
        expect(row.ownField).toBeNull();
        expect(row.canInstall).toBe(false);
        expect(row.problem).toMatch(/сопоставьте/);
    });

    it('mapped: сопоставление с живым подходящим полем главнее нашего', () => {
        const row = buildImportFieldReportRow(
            'region',
            input({
                override: { region: 'UF_CRM_1791463469310' },
                live: portalLive({
                    UF_CRM_1791463469310: str('Регион (ОП Ростов)'),
                    UF_CRM_OP_IMPORT_REGION: str('Регион'),
                }),
                modelFieldName: model({
                    op_import_region: 'UF_CRM_OP_IMPORT_REGION',
                }),
            }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.mapped);
        expect(row.mapping).toEqual({
            fieldName: 'UF_CRM_1791463469310',
            title: 'Регион (ОП Ростов)',
            type: 'string',
            multiple: false,
            exists: true,
            compatible: true,
        });
        expect(row.problem).toBeNull();
    });

    it('mapped_broken: сопоставленного поля нет на портале', () => {
        const row = buildImportFieldReportRow(
            'segment',
            input({ override: { segment: 'UF_CRM_404' } }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.mapped_broken);
        expect(row.mapping).toMatchObject({ exists: false, title: null });
        expect(row.problem).toBe('Поля UF_CRM_404 нет на портале.');
    });

    it('mapped_broken: тип не подходит', () => {
        const row = buildImportFieldReportRow(
            'listNameList',
            input({
                override: { listNameList: 'UF_CRM_7' },
                live: portalLive({ UF_CRM_7: str('Источник') }),
            }),
        );
        expect(row.status).toBe(IMPORT_FIELD_STATUS.mapped_broken);
        expect(row.mapping).toMatchObject({ exists: true, compatible: false });
        expect(row.problem).toMatch(/другого типа/);
    });
});

describe('цели контакта', () => {
    it('сверяются с полями контакта и моделью контакта, а не компании', () => {
        const name = 'UF_CRM_OP_IMPORT_AMOUNT';
        const live = portalLive({}, { [name]: { type: 'money' } });
        const modelFieldName = model({}, { op_import_amount: name });
        const data = input({ live, modelFieldName });

        expect(buildImportFieldReportRow('contactAmount', data)).toMatchObject({
            entity: 'contact',
            status: IMPORT_FIELD_STATUS.our_installed,
        });
        expect(buildImportFieldReportRow('amount', data)).toMatchObject({
            entity: 'company',
            status: IMPORT_FIELD_STATUS.missing,
        });
    });
});

describe('кандидаты для выбора', () => {
    const live: LiveCompanyFields = {
        TITLE: { type: 'string', title: 'Название' },
        UF_CRM_B: str('Яблоко'),
        UF_CRM_A: str('Арбуз'),
        UF_CRM_M: str('Много', true),
        UF_CRM_L: { type: 'enumeration', formLabel: 'Список' },
    };

    it('только UF-поля подходящего типа, по названию', () => {
        const row = buildImportFieldReportRow(
            'region',
            input({ live: portalLive(live) }),
        );
        expect(row.candidates).toEqual([
            { fieldName: 'UF_CRM_A', title: 'Арбуз' },
            { fieldName: 'UF_CRM_B', title: 'Яблоко' },
        ]);
        expect(
            buildImportFieldReportRow(
                'listNameList',
                input({ live: portalLive(live) }),
            ).candidates,
        ).toEqual([{ fieldName: 'UF_CRM_L', title: 'Список' }]);
        expect(
            buildImportFieldReportRow(
                'innPool',
                input({ live: portalLive(live) }),
            ).candidates,
        ).toEqual([{ fieldName: 'UF_CRM_M', title: 'Много' }]);
    });
});

describe('buildImportFieldReport', () => {
    it('все колонки в порядке реестра', () => {
        const rows = buildImportFieldReport(input());
        expect(rows.map(row => row.target)).toEqual([
            'region',
            'segment',
            'listName',
            'listNameList',
            'amount',
            'source',
            'competitors',
            'competitorKit',
            'competitorRaw',
            'inn',
            'innPool',
            'contactAmount',
            'contactCompetitors',
            'contactCompetitorKit',
            'contactCompetitorRaw',
        ]);
        expect(rows.find(row => row.target === 'inn')?.label).toBe('ИНН');
    });
});

describe('portalModelFieldName', () => {
    it('код → UF-имя через PortalModel; нет поля — null', () => {
        const fieldName = portalModelFieldName({
            getContactField: code =>
                code === 'op_inn'
                    ? ({ code, bitrixId: 'C_INN' } as never)
                    : undefined,
            getCompanyFieldByCode: code =>
                code === 'op_inn'
                    ? ({ code, bitrixId: 'OP_INN' } as never)
                    : undefined,
            getFieldBitrixId: field =>
                `UF_CRM_${String((field as { bitrixId: string }).bitrixId)}`,
        });
        expect(fieldName('company', 'op_inn')).toBe('UF_CRM_OP_INN');
        expect(fieldName('contact', 'op_inn')).toBe('UF_CRM_C_INN');
        expect(fieldName('company', 'op_import_region')).toBeNull();
    });
});
