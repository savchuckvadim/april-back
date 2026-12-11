import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import {
    buildImportWritePlan,
    DEFAULT_IMPORT_ACTION_CHOICE,
    mergeCandidates,
} from '../import-write-plan.builder';
import { company, match } from './fixtures/write.fixtures';

const companies = [company('a'), company('b'), company('c'), company('d')];

describe('mergeCandidates', () => {
    it('компании по порядку признаков ИНН → телефон → почта → название, контакт даёт свою компанию', () => {
        const result = mergeCandidates([
            match({ via: 'title', id: 5 }),
            match({
                via: 'phone',
                entityType: DuplicateEntityType.CONTACT,
                id: 900,
                companies: [
                    {
                        entityType: DuplicateEntityType.COMPANY,
                        id: 6,
                        title: 'X',
                        assignedById: 1,
                    },
                ],
            }),
            match({ via: 'inn', id: 7 }),
            match({ via: 'email', id: 7 }),
        ]);
        expect(result).toEqual([
            { companyId: 7, via: 'inn' },
            { companyId: 6, via: 'phone' },
            { companyId: 5, via: 'title' },
        ]);
    });

    it('контакт без компании — не кандидат', () => {
        expect(
            mergeCandidates([
                match({
                    via: 'phone',
                    entityType: DuplicateEntityType.CONTACT,
                }),
            ]),
        ).toEqual([]);
    });
});

describe('buildImportWritePlan', () => {
    it('по умолчанию: новые создаются, совпавшие дописываются; ответственные новых — по кругу', () => {
        const plans = buildImportWritePlan({
            companies,
            duplicates: [
                {
                    groupKey: 'b',
                    rowNumbers: [3],
                    title: 'b',
                    inn: null,
                    matches: [match({ id: 50 })],
                },
            ],
            choice: DEFAULT_IMPORT_ACTION_CHOICE,
            responsibleIds: [1, 2],
        });
        expect(
            plans.map(p => [
                p.groupKey,
                p.action,
                p.responsibleId,
                p.targetCompanyId,
            ]),
        ).toEqual([
            ['a', 'create', 1, null],
            ['b', 'merge', null, 50],
            ['c', 'create', 2, null],
            ['d', 'create', 1, null],
        ]);
        expect(plans.map(p => p.index)).toEqual([0, 1, 2, 3]);
    });

    it('несколько совпавших компаний: берётся по ИНН, предупреждение со списком', () => {
        const [first] = buildImportWritePlan({
            companies: [company('a')],
            duplicates: [
                {
                    groupKey: 'a',
                    rowNumbers: [2],
                    title: 'a',
                    inn: null,
                    matches: [
                        match({ via: 'title', id: 3 }),
                        match({ via: 'inn', id: 4 }),
                    ],
                },
            ],
            choice: DEFAULT_IMPORT_ACTION_CHOICE,
            responsibleIds: [1],
        });
        expect(first.targetCompanyId).toBe(4);
        expect(first.warnings[0]).toContain('Дописываем в 4');
        expect(first.warnings[0]).toContain('ИНН');
    });

    it('групповые и точечные решения; merge без кандидата — create с предупреждением', () => {
        const plans = buildImportWritePlan({
            companies,
            duplicates: [
                {
                    groupKey: 'b',
                    rowNumbers: [3],
                    title: 'b',
                    inn: null,
                    matches: [match({ id: 50 })],
                },
            ],
            choice: {
                newCompanies: 'skip',
                matchedCompanies: 'create',
                overrides: { c: 'create', d: 'merge' },
            },
            responsibleIds: [9],
        });
        expect(plans.map(p => p.action)).toEqual([
            'skip',
            'create',
            'create',
            'create',
        ]);
        expect(plans[0].responsibleId).toBeNull();
        expect(plans[3].warnings[0]).toContain('будет создана');
    });
});
