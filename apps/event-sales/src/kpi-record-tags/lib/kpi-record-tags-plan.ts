import type { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import type { KpiRecordFacts } from './kpi-record-element';
import {
    editableCodesOf,
    editableTagsOf,
    mergeRecordTags,
    sameCodeSet,
} from './kpi-record-tags-merge';

/** Строка записи с текущими фактами. */
export interface KpiTagsPlanRow {
    readonly facts: KpiRecordFacts;
}

/** Что записать в строку. */
export interface KpiTagsPlannedRow<Row extends KpiTagsPlanRow> {
    readonly row: Row;
    readonly before: readonly string[];
    readonly after: readonly string[];
}

/**
 * Отметки, с которыми открывали форму, ещё совпадают с записью KPI —
 * иначе её признаки только что изменили (409). Сравниваются только
 * варианты правки: прочие коды формы не касаются.
 */
export function expectedTagsMatch(
    current: readonly string[],
    expected: readonly string[],
    editable: readonly EventTagDefinition[],
): boolean {
    const editableCodes = new Set(editable.map(tag => tag.code));
    return sameCodeSet(
        editableCodesOf(current, editable),
        expected.filter(code => editableCodes.has(code)),
    );
}

/**
 * План перезаписи строк события: KPI и её пара в истории — по вариантам
 * правки записи KPI (одна запись — один набор); копии уникальных — по
 * своему виду (презентация, без источника). У каждой строки свои
 * автопризнаки и прочие коды остаются как были.
 */
export function planRecordTags<Row extends KpiTagsPlanRow>(
    rows: {
        readonly kpi: Row;
        readonly history: Row | null;
        readonly uniq: readonly Row[];
    },
    chosen: readonly string[],
    catalog: readonly EventTagDefinition[],
): KpiTagsPlannedRow<Row>[] {
    const kpiEditable = editableTagsOf(rows.kpi.facts, catalog);
    const plan = (
        item: Row,
        editable: readonly EventTagDefinition[],
    ): KpiTagsPlannedRow<Row> => ({
        row: item,
        before: item.facts.tags,
        after: mergeRecordTags(item.facts.tags, chosen, editable),
    });
    return [
        plan(rows.kpi, kpiEditable),
        ...(rows.history ? [plan(rows.history, kpiEditable)] : []),
        ...rows.uniq.map(item =>
            plan(item, editableTagsOf(item.facts, catalog)),
        ),
    ];
}
