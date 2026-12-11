import {
    BULK_SHAPE,
    BULK_TITLE_FILTER,
    BULK_VALUES_CHUNK,
    buildBulkSearchPlan,
    buildEntityByIdPlan,
    createCmdSequence,
    splitOverflowCommand,
} from '../bulk-search-plan.builder';
import { BulkDuplicateQuery } from '../bulk-duplicate.types';
import { DuplicateEntityType } from '../../type/duplicate.type';
import { findByCommPhones } from '../bulk-value.util';

const query = (
    key: string,
    patch: Partial<BulkDuplicateQuery> = {},
): BulkDuplicateQuery => ({
    key,
    inns: [],
    phones: [],
    emails: [],
    titles: [],
    ...patch,
});

describe('buildBulkSearchPlan', () => {
    it('findByCommPhones: 10 цифр, «8…» и «+7…» — пара написаний; чужой формат — как есть', () => {
        expect(findByCommPhones('9281112233')).toEqual([
            '79281112233',
            '9281112233',
        ]);
        expect(findByCommPhones('89281112233')).toEqual([
            '79281112233',
            '9281112233',
        ]);
        expect(findByCommPhones('+7 (928) 111-22-33')).toEqual([
            '79281112233',
            '9281112233',
        ]);
        expect(findByCommPhones('375291112233')).toEqual(['375291112233']);
    });

    it('ИНН — реквизиты и каждое поле ИНН компании одной командой на пачку значений', () => {
        const plan = buildBulkSearchPlan(
            {
                queries: [
                    query('a', { inns: ['7707083893'] }),
                    query('b', { inns: ['7707083893', '500100732259'] }),
                ],
                companyInnFields: ['UF_CRM_OP_INN', 'UF_CRM_OLD'],
            },
            createCmdSequence(),
        );
        expect(plan.map(c => c.meta.shape)).toEqual([
            BULK_SHAPE.requisite,
            BULK_SHAPE.companyInn,
            BULK_SHAPE.companyInn,
        ]);
        expect(plan[0].params.filter).toMatchObject({
            RQ_INN: ['7707083893', '500100732259'],
        });
        expect(plan[2].params).toMatchObject({
            filter: { UF_CRM_OLD: ['7707083893', '500100732259'] },
        });
        // Поле ИНН в select — иначе не понять, какое значение совпало.
        expect(plan[2].params.select).toContain('UF_CRM_OLD');
    });

    it('ИНН режутся пачками по BULK_VALUES_CHUNK', () => {
        const inns = Array.from({ length: BULK_VALUES_CHUNK + 1 }, (_, i) =>
            String(1000000000 + i),
        );
        const plan = buildBulkSearchPlan(
            { queries: [query('a', { inns })], companyInnFields: [] },
            createCmdSequence(),
        );
        expect(plan).toHaveLength(2);
        expect(plan[1].meta.values).toHaveLength(1);
    });

    it('телефон и почта — по одному значению на команду, без повторов между компаниями', () => {
        const plan = buildBulkSearchPlan(
            {
                queries: [
                    query('a', {
                        phones: ['9281112233'],
                        emails: ['A+b@x.ru'],
                    }),
                    query('b', {
                        phones: ['+7 928 111-22-33'],
                        emails: ['a+b@x.ru'],
                    }),
                ],
                companyInnFields: [],
            },
            createCmdSequence(),
        );
        expect(plan).toHaveLength(2);
        // Битрикс находит номер только тем написанием, каким он записан в
        // CRM: «7…» для «8…»/«+7…» и 10 цифр для записанного без кода —
        // оба в одной команде, совпавшее значение — исходное.
        expect(plan[0].params).toEqual({
            type: 'PHONE',
            values: ['79281112233', '9281112233'],
        });
        expect(plan[0].meta.values).toEqual(['9281112233']);
        // «+» в batch-строке стал бы пробелом — экранирован.
        expect(plan[1].params).toEqual({
            type: 'EMAIL',
            values: ['A%2Bb@x.ru'],
        });
        expect(plan[1].meta.values).toEqual(['A+b@x.ru']);
    });

    it('название — точный фильтр =TITLE массивом, «&» экранирован, ключи команд уникальны', () => {
        const plan = buildBulkSearchPlan(
            {
                queries: [
                    query('a', { titles: ['Иванов & Ко'] }),
                    query('b', { titles: ['ИВАНОВ  & ко'] }),
                    query('c', { titles: ['Ромашка'] }),
                ],
                companyInnFields: [],
            },
            createCmdSequence(),
        );
        expect(plan).toHaveLength(1);
        expect(plan[0].params.filter).toEqual({
            [BULK_TITLE_FILTER]: ['Иванов %26 Ко', 'Ромашка'],
        });
        expect(plan[0].meta.values).toEqual(['Иванов & Ко', 'Ромашка']);
    });

    it('пустой вход — пустой план', () => {
        expect(
            buildBulkSearchPlan(
                { queries: [query('a')], companyInnFields: ['UF_CRM_OP_INN'] },
                createCmdSequence(),
            ),
        ).toEqual([]);
    });
});

describe('splitOverflowCommand и buildEntityByIdPlan', () => {
    it('переполненный список пересылается по одному значению с тем же полем', () => {
        const next = createCmdSequence();
        const [command] = buildBulkSearchPlan(
            {
                queries: [query('a', { titles: ['А1', 'Б2'] })],
                companyInnFields: [],
            },
            next,
        );
        const split = splitOverflowCommand(command, next);
        expect(split.map(c => c.meta.values)).toEqual([['А1'], ['Б2']]);
        expect(new Set(split.map(c => c.cmd)).size).toBe(2);
        expect(splitOverflowCommand(split[0], next)).toEqual([]);
    });

    it('дозапрос по ID — пачками по 50 без повторов', () => {
        const ids = Array.from({ length: 51 }, (_, i) => i + 1);
        const plan = buildEntityByIdPlan(
            new Map([[DuplicateEntityType.CONTACT, [...ids, 1]]]),
            createCmdSequence(),
        );
        expect(plan).toHaveLength(2);
        expect(plan[0].method).toBe('crm.contact.list');
        expect(plan[0].params.select).toContain('COMPANY_ID');
        expect(plan[1].meta.values).toEqual(['51']);
    });
});
