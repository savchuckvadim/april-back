import type { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import {
    chosenSaleSourceIssue,
    editableCodesOf,
    editableTagsOf,
    mergeRecordTags,
    reportTypesOfRecord,
    saleSourceOfTags,
    sameCodeSet,
} from '../lib/kpi-record-tags-merge';
import { expectedTagsMatch, planRecordTags } from '../lib/kpi-record-tags-plan';
import type { KpiRecordFacts } from '../lib/kpi-record-element';

/**
 * Что правится в записи: только ручные признаки каталога, подходящие типу
 * записи (и источник — только у финала «Продажа»); автопризнаки и коды вне
 * каталога остаются как были.
 */
const LAW_FORUM: EventTagDefinition = {
    code: 'law_forum',
    title: 'Юрфорум',
    types: ['presentation'],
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
    types: [],
    group: 'sale_source',
};
const SEMINAR: EventTagDefinition = {
    code: 'sale_src_seminar',
    title: 'Семинар',
    types: [],
    group: 'sale_source',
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

    it('финал «Продажа»: все признаки каталога и источники продажи', () => {
        expect(codes(editableTagsOf(kind('ev_success'), CATALOG))).toEqual(
            codes(CATALOG),
        );
    });

    it('финал «Отказ»: признаки без источников', () => {
        expect(codes(editableTagsOf(kind('ev_fail'), CATALOG))).toEqual([
            'law_forum',
            'vip',
            'site_only',
        ]);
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

    it('два источника — пишется первый по каталогу', () => {
        expect(
            mergeRecordTags([], ['sale_src_seminar', 'sale_src_xo'], editable),
        ).toEqual(['sale_src_xo']);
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

describe('источник продажи при правке', () => {
    const editable = editableTagsOf(kind('ev_success'), CATALOG);

    it('один — ок; два — multiple; нет при обязательном — missing', () => {
        expect(chosenSaleSourceIssue(['sale_src_xo'], editable, true)).toBe(
            null,
        );
        expect(
            chosenSaleSourceIssue(
                ['sale_src_xo', 'sale_src_seminar'],
                editable,
                false,
            ),
        ).toBe('multiple');
        expect(chosenSaleSourceIssue(['vip'], editable, true)).toBe('missing');
        expect(chosenSaleSourceIssue(['vip'], editable, false)).toBe(null);
    });

    it('у не-«Продажи» источник не проверяется', () => {
        expect(
            chosenSaleSourceIssue(
                [],
                editableTagsOf(kind('call'), CATALOG),
                true,
            ),
        ).toBe(null);
    });

    it('источник набора — первый код группы', () => {
        expect(saleSourceOfTags(['vip', 'sale_src_seminar'], CATALOG)).toBe(
            'sale_src_seminar',
        );
        expect(saleSourceOfTags(['vip'], CATALOG)).toBeNull();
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
