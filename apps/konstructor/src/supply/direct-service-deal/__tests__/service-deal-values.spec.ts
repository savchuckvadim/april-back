import { normalizeArmIds, readArmIds } from '../lib/arm-deal-values';
import { buildServiceDealValues } from '../lib/service-deal-values';
import { buildSupplyFormDealValues } from '../lib/supply-form-deal-values';
import {
    fieldsWithout,
    formItem,
    makeContext,
    makeDto,
    makePortalModel,
    PORTAL_FIELDS,
    portalField,
    sourceDeal,
} from './handover.fixtures';

describe('форма «Поставка» → поля сервисной сделки', () => {
    it('дата, строка и вариант списка ложатся в поля с теми же кодами', () => {
        const values = buildSupplyFormDealValues(
            [
                formItem({
                    code: 'sale_date',
                    type: 'date',
                    value: '2026-12-28',
                }),
                formItem({
                    code: 'situation_comments',
                    type: 'text',
                    value: '  Ждут доступ  ',
                }),
                formItem({
                    code: 'finance',
                    type: 'select',
                    value: { code: 'yes' },
                }),
            ],
            makePortalModel(),
        );

        expect(values).toEqual({
            UF_CRM_SALE_DATE: '2026-12-28',
            UF_CRM_SITUATION_COMMENTS: 'Ждут доступ',
            UF_CRM_FINANCE: '11',
        });
    });

    it('«В процессе» у счёта на портале хранится кодом in_work', () => {
        const values = buildSupplyFormDealValues(
            [
                formItem({
                    code: 'invoice_result',
                    type: 'select',
                    value: { code: 'in_progress' },
                }),
            ],
            makePortalModel(),
        );

        expect(values).toEqual({ UF_CRM_INVOICE_RESULT: '21' });
    });

    it('номер счёта из формы в поле нумератора не пишется', () => {
        const values = buildSupplyFormDealValues(
            [
                formItem({
                    code: 'invoice_number',
                    type: 'string',
                    value: '№ 245 от 01.12.2026',
                }),
            ],
            makePortalModel(),
        );

        expect(values).toEqual({});
    });

    it.each([
        ['пустая строка', { type: 'text', value: '   ' }],
        [
            'вариант, которого нет на портале',
            { type: 'select', value: { code: 'maybe' } },
        ],
        ['тип поля портала другой', { type: 'date', value: '2026-12-28' }],
    ])('%s: поле пропускается', (_label, over) => {
        const code = over.type === 'select' ? 'finance' : 'situation_comments';

        expect(
            buildSupplyFormDealValues(
                [formItem({ code, ...over })],
                makePortalModel(),
            ),
        ).toEqual({});
    });
});

describe('id комплектов в АРМ', () => {
    it('пробелы, пустые и повторы убираются, порядок ввода остаётся', () => {
        expect(normalizeArmIds([' 7002 ', '', '7001', '7002'])).toEqual([
            '7002',
            '7001',
        ]);
    });

    it.each([
        ['список', ['7001', 7002], ['7001', '7002']],
        ['одна строка', '7001', ['7001']],
        ['пустое поле Битрикса', false, []],
        ['поля нет', undefined, []],
    ])('из поля сделки: %s', (_label, raw, expected) => {
        expect(readArmIds(raw)).toEqual(expected);
    });
});

describe('buildServiceDealValues', () => {
    it('сервисная воронка, компания, ответственный и ссылка на продажу', () => {
        const values = buildServiceDealValues(makeContext(), '5');

        expect(values).toMatchObject({
            TITLE: 'ООО Ромашка',
            CATEGORY_ID: '5',
            COMPANY_ID: '555',
            ASSIGNED_BY_ID: '77',
            UF_CRM_TO_SALE_DEAL: 'D_100',
            UF_CRM_NOTE: 'из сделки продажи',
        });
    });

    it('форма важнее исходной сделки', () => {
        const values = buildServiceDealValues(
            makeContext({
                dto: makeDto({
                    supplyReport: [
                        formItem({
                            code: 'situation_comments',
                            type: 'text',
                            value: 'из формы',
                        }),
                    ],
                }),
                sourceDeal: sourceDeal({
                    UF_CRM_SITUATION_COMMENTS: 'старый комментарий',
                }),
            }),
            '5',
        );

        expect(values.UF_CRM_SITUATION_COMMENTS).toBe('из формы');
    });

    it('рег. лист и id комплектов из окна ложатся в свои поля', () => {
        const values = buildServiceDealValues(makeContext(), '5');

        expect(values.UF_CRM_RPA_ARM_CLIENT_ID).toBe('61-000-002');
        expect(values.UF_CRM_RPA_ARM_COMPLECT_ID).toEqual(['7001', '7002']);
    });

    it('поле id комплектов обычное: значения через запятую', () => {
        const portalModel = makePortalModel({
            fields: [
                ...fieldsWithout('rpa_arm_complect_id'),
                portalField('rpa_arm_complect_id', 'string'),
            ],
        });

        expect(
            buildServiceDealValues(makeContext({ portalModel }), '5')
                .UF_CRM_RPA_ARM_COMPLECT_ID,
        ).toBe('7001, 7002');
    });

    it('менеджер убрал id комплектов: старые из исходной сделки не возвращаются', () => {
        const values = buildServiceDealValues(
            makeContext({
                armIds: [],
                sourceDeal: sourceDeal({
                    UF_CRM_RPA_ARM_COMPLECT_ID: ['6999'],
                }),
            }),
            '5',
        );

        expect(values).not.toHaveProperty('UF_CRM_RPA_ARM_COMPLECT_ID');
    });

    it('договор, счёт и отчёт исходной сделки очищаются', () => {
        const values = buildServiceDealValues(
            makeContext({
                sourceDeal: sourceDeal({
                    UF_CRM_CURRENT_CONTRACT: { id: 9 },
                }),
            }),
            '5',
        );

        expect(values).toMatchObject({
            UF_CRM_CURRENT_CONTRACT: '',
            UF_CRM_CURRENT_INVOICE: '',
            UF_CRM_CURRENT_SUPLY: '',
        });
    });

    describe('стадия по концу договора', () => {
        beforeEach(() => {
            jest.useFakeTimers().setSystemTime(
                new Date('2026-12-28T10:00:00Z'),
            );
        });
        afterEach(() => jest.useRealTimers());

        it.each([
            ['осталось три недели', '2027-01-18', 'C5:REG_ONE'],
            ['осталась неделя', '2027-01-04', 'C5:REG_TWO_WEEKS'],
            ['договор на год', '2027-12-31', 'C5:IN_WORK'],
            ['даты нет', '', 'C5:IN_WORK'],
        ])('%s', (_label, contractEnd, stageId) => {
            const values = buildServiceDealValues(
                makeContext({
                    sourceDeal: sourceDeal({
                        UF_CRM_CONTRACT_END: contractEnd,
                    }),
                }),
                '5',
            );

            expect(values.STAGE_ID).toBe(stageId);
        });
    });

    it('поля связи на портале нет: остальное собирается как обычно', () => {
        const portalModel = makePortalModel({
            fields: PORTAL_FIELDS.filter(
                field => field.code !== 'to_sale_deal',
            ),
        });
        const values = buildServiceDealValues(
            makeContext({ portalModel }),
            '5',
        );

        expect(values).not.toHaveProperty('UF_CRM_TO_SALE_DEAL');
        expect(values.CATEGORY_ID).toBe('5');
    });
});
