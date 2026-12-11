import { DuplicateEntityType } from '../../type/duplicate.type';
import { BulkDuplicateQuery } from '../bulk-duplicate.types';
import { parseBulkResponse } from '../bulk-response.parser';
import {
    BULK_LIST_PAGE,
    BulkCommand,
    buildBulkSearchPlan,
    buildEntityByIdPlan,
    createCmdSequence,
} from '../bulk-search-plan.builder';

const planOf = (
    patch: Partial<BulkDuplicateQuery>,
    fields: string[] = [],
): BulkCommand[] =>
    buildBulkSearchPlan(
        {
            queries: [
                {
                    key: 'k',
                    inns: [],
                    phones: [],
                    emails: [],
                    titles: [],
                    ...patch,
                },
            ],
            companyInnFields: fields,
        },
        createCmdSequence(),
    );

describe('parseBulkResponse', () => {
    it('findbycomm: компании и контакты с совпавшим номером, лиды отброшены', () => {
        const [command] = planOf({ phones: ['9281112233'] });
        const parsed = parseBulkResponse(command, {
            COMPANY: [10],
            CONTACT: ['20'],
            LEAD: [30],
        });
        expect(parsed.hits).toEqual([
            expect.objectContaining({
                entityType: DuplicateEntityType.COMPANY,
                id: 10,
                via: 'phone',
                valueKey: '9281112233',
                source: 'findbycomm',
            }),
            expect.objectContaining({
                entityType: DuplicateEntityType.CONTACT,
                id: 20,
            }),
        ]);
    });

    it('findbycomm без совпадений отдаёт пустой массив — это не ошибка', () => {
        const [command] = planOf({ emails: ['a@b.ru'] });
        expect(parseBulkResponse(command, []).hits).toEqual([]);
    });

    it('реквизиты: компания и контакт по совпавшему ИНН, чужие типы отброшены', () => {
        const [command] = planOf({ inns: ['7707083893'] });
        const parsed = parseBulkResponse(command, [
            { ENTITY_TYPE_ID: '4', ENTITY_ID: '5', RQ_INN: '7707083893' },
            { ENTITY_TYPE_ID: '3', ENTITY_ID: '6', RQ_INN: '7707083893' },
            { ENTITY_TYPE_ID: '8', ENTITY_ID: '7', RQ_INN: '7707083893' },
        ]);
        expect(parsed.hits.map(h => `${h.entityType}:${h.id}`)).toEqual([
            'COMPANY:5',
            'CONTACT:6',
        ]);
    });

    it('поле ИНН компании: значение из списка через запятую, метка импорта распознана', () => {
        const [, command] = planOf({ inns: ['7707083893'] }, ['UF_CRM_OLD']);
        const parsed = parseBulkResponse(command, [
            {
                ID: '11',
                TITLE: 'Сбер',
                ASSIGNED_BY_ID: '3',
                UF_CRM_OLD: 'ИНН 7707083893, 500100732259',
                ORIGINATOR_ID: 'april-import',
                ORIGIN_ID: 'imp1:4',
            },
        ]);
        expect(parsed.hits).toEqual([
            expect.objectContaining({
                id: 11,
                valueKey: '7707083893',
                source: 'UF_CRM_OLD',
            }),
        ]);
        expect(parsed.infos[0]).toMatchObject({
            title: 'Сбер',
            assignedById: 3,
            createdByImport: 'imp1',
        });
    });

    it('точное название: строка раскладывается по своему названию без учёта регистра и «ё»', () => {
        const [command] = planOf({ titles: ['Ёлка', 'Сосна'] });
        const parsed = parseBulkResponse(command, [{ ID: '1', TITLE: 'ЕЛКА' }]);
        expect(parsed.hits).toEqual([
            expect.objectContaining({ id: 1, via: 'title', valueKey: 'елка' }),
        ]);
    });

    it('полная страница — переполнение', () => {
        const [command] = planOf({ titles: ['А', 'Б'] });
        const rows = Array.from({ length: BULK_LIST_PAGE }, (_, i) => ({
            ID: String(i + 1),
            TITLE: 'А',
        }));
        expect(parseBulkResponse(command, rows).overflow).toBe(true);
    });

    it('дозапрос по ID: ФИО и компания контакта, без попаданий', () => {
        const [command] = buildEntityByIdPlan(
            new Map([[DuplicateEntityType.CONTACT, [7]]]),
            createCmdSequence(),
        );
        const parsed = parseBulkResponse(command, {
            items: [
                {
                    ID: '7',
                    LAST_NAME: 'Петрова',
                    NAME: 'Анна',
                    COMPANY_ID: '9',
                },
            ],
        });
        expect(parsed.hits).toEqual([]);
        expect(parsed.infos[0]).toMatchObject({
            title: 'Петрова Анна',
            companyId: 9,
            assignedById: null,
        });
    });
});
