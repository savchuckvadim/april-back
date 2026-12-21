import { parseOnecCatalogJson } from '../lib/parse-onec-catalog-json';
import { planCatalogImport } from '../lib/plan-catalog-import';
import {
    normalizeOnecName,
    suggestByInn,
    suggestByName,
    suggestContractKind,
} from '../lib/suggest-onec-item';
import { OnecCatalogItem } from '../type/onec-catalog.type';

const GUID_A = '522214b4-bb61-11e9-9883-28c63f46030b';
const GUID_B = '045918fe-b6b6-11ef-9883-28c63f46030b';

const stored = (patch: Partial<OnecCatalogItem>): OnecCatalogItem => ({
    id: '6a0c1f0e-2b9d-4a51-9f1c-0f2e7a3b4c51',
    portalId: 1,
    catalog: 'размещение',
    itemKey: GUID_A,
    guid: GUID_A,
    code: '37',
    name: 'интернет',
    synonym: null,
    isFolder: false,
    inn: null,
    kpp: null,
    position: 0,
    data: {},
    removedAt: null,
    ...patch,
});

describe('parseOnecCatalogJson', () => {
    it('BOM срезается, ключ — guid, у перечислений — имя; без имени и повторы пропускаются', () => {
        const parsed = parseOnecCatalogJson(
            '﻿' +
                JSON.stringify({
                    Комплекты: [
                        {
                            guid: GUID_A.toUpperCase(),
                            code: 1,
                            name: 'ГАРАНТ-Бухгалтер',
                        },
                        { guid: GUID_A, code: 2, name: 'Повтор' },
                        { code: 3 },
                    ],
                    ВидДоговора: [
                        { name: 'ИнтернетОбщ', synonym: 'ИнтернетОбщ' },
                    ],
                    Организации: [
                        {
                            guid: GUID_B,
                            name: 'Апрель ООО',
                            inn: '2629006843',
                            kpp: '262901001',
                        },
                    ],
                }),
        );
        const complects = parsed.catalogs.get('Комплекты') ?? [];
        expect(complects).toHaveLength(1);
        expect(complects[0]).toEqual(
            expect.objectContaining({
                itemKey: GUID_A,
                code: '1',
                name: 'ГАРАНТ-Бухгалтер',
            }),
        );
        expect(parsed.catalogs.get('ВидДоговора')?.[0].itemKey).toBe(
            'ИнтернетОбщ',
        );
        expect(parsed.catalogs.get('Организации')?.[0].inn).toBe('2629006843');
        expect(parsed.skipped).toHaveLength(2);
    });

    it('не JSON — понятная ошибка', () => {
        expect(() => parseOnecCatalogJson('не json')).toThrow(
            'не похож на JSON',
        );
    });
});

describe('planCatalogImport', () => {
    it('новый guid с тем же кодом и именем — переезд соответствий', () => {
        const parsed =
            parseOnecCatalogJson(
                JSON.stringify({
                    размещение: [
                        { guid: GUID_B, code: '37', name: 'интернет' },
                    ],
                }),
            ).catalogs.get('размещение') ?? [];

        const plan = planCatalogImport('размещение', parsed, [stored({})]);

        expect(plan.section).toEqual(
            expect.objectContaining({ created: 1, removed: 1, unchanged: 0 }),
        );
        expect(plan.moved).toEqual([
            { fromKey: GUID_A, toKey: GUID_B, name: 'интернет' },
        ]);
    });

    it('изменилось имя — обновление; вернулся удалённый — восстановление', () => {
        const parsed =
            parseOnecCatalogJson(
                JSON.stringify({
                    доставка: [
                        {
                            guid: GUID_A,
                            code: '14',
                            name: 'специалистом Лицензиара',
                        },
                        { guid: GUID_B, code: '15', name: 'курьером' },
                    ],
                }),
            ).catalogs.get('доставка') ?? [];
        const plan = planCatalogImport('доставка', parsed, [
            stored({
                catalog: 'доставка',
                code: '14',
                name: 'в офисе Лицензиата',
            }),
            stored({
                id: '6a0c1f0e-2b9d-4a51-9f1c-0f2e7a3b4c52',
                catalog: 'доставка',
                itemKey: GUID_B,
                guid: GUID_B,
                code: '15',
                name: 'курьером',
                position: 1,
                removedAt: new Date(),
            }),
        ]);
        expect(plan.update).toHaveLength(1);
        expect(plan.restore).toHaveLength(1);
        expect(plan.remove).toHaveLength(0);
    });
});

describe('автоподбор соответствий', () => {
    it('нормализация имён: префикс «Гарант», кавычки, цифры и порядок слов', () => {
        expect(normalizeOnecName('ГАРАНТ-Бухгалтер')).toBe(
            normalizeOnecName('Гарант-Бухгалтер'),
        );
        expect(normalizeOnecName('1од-интернет')).toBe(
            normalizeOnecName('Интернет 1 ОД'),
        );
        expect(normalizeOnecName('«Законодательство России»;')).toBe(
            'законодательство россии',
        );
    });

    it('«+» значим: «Классик» и «Классик +» различаются, «Классик+» и «Классик +» совпадают', () => {
        expect(normalizeOnecName('Классик')).toBe('классик');
        expect(normalizeOnecName('Классик +')).toBe('plus классик');
        expect(normalizeOnecName('Классик+')).toBe(
            normalizeOnecName('Классик +'),
        );
        expect(normalizeOnecName('Гарант-Классик+')).toBe(
            normalizeOnecName('ГАРАНТ-Классик +'),
        );
        expect(normalizeOnecName('Классик')).not.toBe(
            normalizeOnecName('Классик +'),
        );
        // без «+» прежняя нормализация не меняется
        expect(normalizeOnecName('Гарант-Бухгалтер;')).toBe('бухгалтер');
    });

    it('подсказки различают пару «X» и «X +»', () => {
        const items = [
            stored({ itemKey: 'k', name: 'ГАРАНТ-Классик' }),
            stored({ itemKey: 'kp', name: 'ГАРАНТ-Классик +' }),
        ];
        expect(suggestByName(['Гарант-Классик'], items)?.itemKey).toBe('k');
        expect(suggestByName(['Гарант-Классик+'], items)?.itemKey).toBe('kp');
        expect(suggestByName(['Классик +'], items)?.itemKey).toBe('kp');
    });

    it('подсказка только при единственном совпадении', () => {
        const items = [
            stored({ itemKey: 'a', name: 'ГАРАНТ-Бухгалтер' }),
            stored({ itemKey: 'b', name: 'тк' }),
            stored({ itemKey: 'c', name: 'тк' }),
        ];
        expect(suggestByName(['Гарант-Бухгалтер'], items)?.itemKey).toBe('a');
        expect(suggestByName(['тк'], items)).toBeNull();
    });

    it('организация — по ИНН; вид договора — правилом для интернет-поставки', () => {
        const orgs = [stored({ itemKey: 'org', inn: '2629006843' })];
        expect(suggestByInn(' 2629006843 ', orgs)?.itemKey).toBe('org');

        const kinds = [
            stored({ itemKey: 'ИнтернетОбщ', name: 'ИнтернетОбщ' }),
            stored({ itemKey: 'ИнтернетБюд', name: 'ИнтернетБюд' }),
        ];
        expect(suggestContractKind('internet', true, kinds)?.name).toBe(
            'ИнтернетБюд',
        );
        expect(suggestContractKind('proxima', false, kinds)).toBeNull();
    });
});
