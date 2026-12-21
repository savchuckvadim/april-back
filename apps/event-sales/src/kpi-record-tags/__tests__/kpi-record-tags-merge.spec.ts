import type { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import {
    editableCodesOf,
    editableTagsOf,
    mergeRecordTags,
    optionGroupOf,
    reportTypesOfRecord,
    saleSourceMissing,
    saleSourcesOfTags,
    recordedSaleSources,
    sameCodeSet,
} from '../lib/kpi-record-tags-merge';
import { expectedTagsMatch, planRecordTags } from '../lib/kpi-record-tags-plan';
import type { KpiRecordFacts } from '../lib/kpi-record-element';

/**
 * Что правится в записи: только ручные признаки каталога, подходящие типу
 * записи; источники продажи (признаки с типом sale, можно несколько) —
 * только у финала «Продажа», там признак с двумя ролями — источник;
 * автопризнаки и коды вне каталога остаются как были.
 */
const LAW_FORUM: EventTagDefinition = {
    code: 'law_forum',
    title: 'Юрфорум',
    types: ['presentation', 'sale'],
};
const VIP: EventTagDefinition = { code: 'vip', title: 'VIP', types: [] };
const SITE_ONLY: EventTagDefinition = {
    code: 'site_only',
    title: 'Только заявка',
    types: ['xoRequest'],
};
const XO: EventTagDefinition = {
    code: 'sale_src_xo',
    title: 'ХО',
    types: ['sale'],
};
const SEMINAR: EventTagDefinition = {
    code: 'sale_src_seminar',
    title: 'Семинар',
    types: ['sale'],
};
const CATALOG = [LAW_FORUM, VIP, SITE_ONLY, XO, SEMINAR];

const kind = (eventType: string, eventAction = 'done') => ({
    eventType,
    eventAction,
});
const codes = (tags: readonly EventTagDefinition[]) => tags.map(t => t.code);

describe('применимость признаков к записи', () => {
    it('«Звонок» — тёплый, доработка, поставка, документ', () => {
        expect(reportTypesOfRecord(kind('call'))).toEqual(
            expect.arrayContaining(['warm', 'refine', 'supply', 'document']),
        );
    });

    it('звонок: признаки для всех; презентационный и «заявочный» — нет; источников нет', () => {
        expect(codes(editableTagsOf(kind('call'), CATALOG))).toEqual(['vip']);
    });

    it('заявка с сайта (item site) — признак типа xoRequest подходит', () => {
        expect(codes(editableTagsOf(kind('site'), CATALOG))).toEqual([
            'vip',
            'site_only',
        ]);
    });

    it('финал «Продажа»: обычные признаки без типа sale и все источники', () => {
        expect(codes(editableTagsOf(kind('ev_success'), CATALOG))).toEqual(
            codes(CATALOG),
        );
    });

    it('финал «Отказ»: обычные признаки без признаков с типом sale', () => {
        expect(codes(editableTagsOf(kind('ev_fail'), CATALOG))).toEqual([
            'vip',
            'site_only',
        ]);
    });

    it('признак с двумя ролями: у презентации — обычный, у «Продажи» — источник', () => {
        expect(codes(editableTagsOf(kind('presentation'), CATALOG))).toEqual([
            'law_forum',
            'vip',
        ]);
        expect(optionGroupOf(kind('presentation'), LAW_FORUM)).toBeNull();
        expect(optionGroupOf(kind('ev_success'), LAW_FORUM)).toBe(
            'sale_source',
        );
        expect(optionGroupOf(kind('ev_success'), XO)).toBe('sale_source');
        expect(optionGroupOf(kind('ev_success'), VIP)).toBeNull();
    });

    it('копия уникальной презентации — как презентация', () => {
        expect(
            codes(editableTagsOf(kind('presentation_uniq'), CATALOG)),
        ).toEqual(['law_forum', 'vip']);
    });
});

describe('mergeRecordTags', () => {
    const editable = editableTagsOf(kind('ev_success'), CATALOG);

    it('автопризнаки и коды вне каталога сохраняются, выбранные — по каталогу', () => {
        expect(
            mergeRecordTags(
                ['vip', 'taken_to_work', 'old_code'],
                ['sale_src_xo', 'law_forum'],
                editable,
            ),
        ).toEqual(['law_forum', 'sale_src_xo', 'taken_to_work', 'old_code']);
    });

    it('снять все ручные — остаются только недоступные правке', () => {
        expect(
            mergeRecordTags(['vip', 'sent_to_decision'], [], editable),
        ).toEqual(['sent_to_decision']);
    });

    it('неподходящий типу признак записи сохраняется, выбрать его нельзя', () => {
        const callEditable = editableTagsOf(kind('call'), CATALOG);
        expect(
            mergeRecordTags(['law_forum'], ['site_only', 'vip'], callEditable),
        ).toEqual(['vip', 'law_forum']);
    });

    it('несколько источников — все, в порядке каталога', () => {
        expect(
            mergeRecordTags(
                [],
                ['sale_src_seminar', 'sale_src_xo', 'law_forum'],
                editable,
            ),
        ).toEqual(['law_forum', 'sale_src_xo', 'sale_src_seminar']);
    });

    it('источник на записи не «Продажа» не пишется', () => {
        expect(
            mergeRecordTags(
                [],
                ['sale_src_xo'],
                editableTagsOf(kind('call'), CATALOG),
            ),
        ).toEqual([]);
    });
});

describe('источники продажи при правке', () => {
    const editable = editableTagsOf(kind('ev_success'), CATALOG);

    it('обязателен — нужен хотя бы один; несколько — можно', () => {
        expect(saleSourceMissing(['vip'], editable, true)).toBe(true);
        expect(saleSourceMissing(['sale_src_xo'], editable, true)).toBe(false);
        expect(
            saleSourceMissing(['sale_src_xo', 'law_forum'], editable, true),
        ).toBe(false);
        expect(saleSourceMissing(['vip'], editable, false)).toBe(false);
    });

    it('у не-«Продажи» источник не проверяется', () => {
        expect(
            saleSourceMissing([], editableTagsOf(kind('call'), CATALOG), true),
        ).toBe(false);
    });

    it('источники набора — все коды с типом sale в порядке каталога', () => {
        expect(
            saleSourcesOfTags(
                ['vip', 'sale_src_seminar', 'law_forum', 'taken_to_work'],
                CATALOG,
            ),
        ).toEqual(['law_forum', 'sale_src_seminar']);
        expect(saleSourcesOfTags(['vip'], CATALOG)).toEqual([]);
    });

    it('записанные источники — и коды, ушедшие из каталога; признаки и автопризнаки мимо', () => {
        expect(
            recordedSaleSources(
                ['vip', 'sale_src_gone', 'law_forum', 'taken_to_work'],
                CATALOG,
            ),
        ).toEqual(['law_forum', 'sale_src_gone']);
        expect(recordedSaleSources(['vip', 'taken_to_work'], CATALOG)).toEqual(
            [],
        );
    });

    it('смена набора — по составу, не по порядку и не по первому коду', () => {
        expect(
            sameCodeSet(
                ['law_forum', 'sale_src_xo'],
                ['sale_src_xo', 'law_forum'],
            ),
        ).toBe(true);
        expect(sameCodeSet(['law_forum'], ['law_forum', 'sale_src_xo'])).toBe(
            false,
        );
    });
});

describe('проверка «уже изменили» (409) и план строк', () => {
    const editable = editableTagsOf(kind('call'), CATALOG);

    it('совпадение по набору вариантов, порядок и прочие коды не важны', () => {
        expect(sameCodeSet(['a', 'b'], ['b', 'a'])).toBe(true);
        expect(editableCodesOf(['taken_to_work', 'vip'], editable)).toEqual([
            'vip',
        ]);
        expect(
            expectedTagsMatch(
                ['vip', 'taken_to_work'],
                ['vip', 'junk'],
                editable,
            ),
        ).toBe(true);
        expect(expectedTagsMatch(['vip'], [], editable)).toBe(false);
    });

    const facts = (
        eventType: string,
        tags: string[],
    ): { facts: KpiRecordFacts } => ({
        facts: {
            elementId: 1,
            code: null,
            eventType,
            eventAction: 'done',
            responsibleId: 10,
            eventDate: '18.12.2026 12:00:00',
            crm: ['CO_1'],
            tags,
            createdAt: null,
        },
    });

    it('KPI и история — по вариантам KPI; копии уникальных — как презентация', () => {
        const kpi = facts('presentation', ['taken_to_work']);
        const history = facts('presentation', ['history_only']);
        const uniq = facts('presentation_uniq', []);

        const plan = planRecordTags(
            { kpi, history, uniq: [uniq] },
            ['law_forum'],
            CATALOG,
        );

        expect(plan.map(item => item.after)).toEqual([
            ['law_forum', 'taken_to_work'],
            ['law_forum', 'history_only'],
            ['law_forum'],
        ]);
        expect(plan[0].row).toBe(kpi);
    });
});
