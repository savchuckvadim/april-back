import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import {
    importMergeTarget,
    mergeCandidateRefs,
    withMergeTarget,
} from '../import-merge-target.util';
import { match } from './fixtures/write.fixtures';

const companyRef = (id: number, title: string) => ({
    entityType: DuplicateEntityType.COMPANY as const,
    id,
    title,
    assignedById: 1,
});

describe('importMergeTarget — куда допишем при «Дописать»', () => {
    it('совпала компания — она и есть цель, без контакта', () => {
        expect(
            importMergeTarget([
                match({ via: 'phone', id: 15, title: 'Ромашка' }),
            ]),
        ).toEqual({
            companyId: 15,
            via: 'phone',
            title: 'Ромашка',
            contact: null,
            candidates: 1,
        });
    });

    it('совпал контакт — цель его компания, контакт виден', () => {
        expect(
            importMergeTarget([
                match({
                    via: 'email',
                    entityType: DuplicateEntityType.CONTACT,
                    id: 900,
                    title: 'Петрова Анна',
                    companies: [companyRef(6, 'Лютик')],
                }),
            ]),
        ).toEqual({
            companyId: 6,
            via: 'email',
            title: 'Лютик',
            contact: { id: 900, title: 'Петрова Анна' },
            candidates: 1,
        });
    });

    it('несколько компаний — выбрана по ИНН, хоть и нашлась последней; число кандидатов', () => {
        const target = importMergeTarget([
            match({ via: 'title', id: 5, title: 'По названию' }),
            match({ via: 'inn', id: 7, title: 'По ИНН' }),
            match({ via: 'email', id: 7, title: 'По ИНН' }),
        ]);
        expect(target).toMatchObject({
            companyId: 7,
            via: 'inn',
            title: 'По ИНН',
            candidates: 2,
        });
    });

    it('совпал только контакт без компании — дописать некуда (null)', () => {
        expect(
            importMergeTarget([
                match({
                    via: 'phone',
                    entityType: DuplicateEntityType.CONTACT,
                    id: 901,
                }),
            ]),
        ).toBeNull();
        expect(importMergeTarget([])).toBeNull();
    });

    it('кандидаты: повтор компании через контакт не дублируется', () => {
        const refs = mergeCandidateRefs([
            match({ via: 'inn', id: 6, title: 'Лютик' }),
            match({
                via: 'phone',
                entityType: DuplicateEntityType.CONTACT,
                id: 900,
                companies: [companyRef(6, 'Лютик'), companyRef(8, 'Василёк')],
            }),
        ]);
        expect(refs.map(ref => [ref.companyId, ref.via])).toEqual([
            [6, 'inn'],
            [8, 'phone'],
        ]);
        expect(refs[1].contact).toEqual({ id: 900, title: 'Портал' });
    });

    it('withMergeTarget: компания с совпадениями получает цель, остальное не меняется', () => {
        const company = {
            groupKey: 'inn:7700000009',
            rowNumbers: [2],
            title: 'Ромашка',
            inn: '7700000009',
            matches: [match({ id: 3, title: 'Ромашка на портале' })],
        };
        expect(withMergeTarget(company)).toEqual({
            ...company,
            mergeTarget: {
                companyId: 3,
                via: 'inn',
                title: 'Ромашка на портале',
                contact: null,
                candidates: 1,
            },
        });
    });
});
