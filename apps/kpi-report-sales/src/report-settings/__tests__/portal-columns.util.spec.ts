import {
    EReportFilterDateMode,
    SavedReportFilterDto,
} from '../dto/report-filter.dto';
import {
    followsPortalColumns,
    NO_PORTAL_COLUMNS,
    withPortalColumns,
} from '../lib/portal-columns.util';

const FOR_ALL_AT = '2026-12-28T10:00:00.000Z';
const BEFORE = '2026-12-28T09:59:59.000Z';
const AFTER = '2026-12-28T10:00:01.000Z';

const saved = (
    fields: Partial<SavedReportFilterDto> = {},
): SavedReportFilterDto => ({
    version: 2,
    actions: ['call_done'],
    dates: { mode: EReportFilterDateMode.week },
    selection: null,
    legacyUserIds: [11, 12],
    ...fields,
});

describe('колонки портала в сохранённом фильтре', () => {
    const portal = { codes: ['presentation_done'], forAllAt: FOR_ALL_AT };

    it('портал колонки не задавал — личный выбор как был', () => {
        const filter = saved();
        expect(withPortalColumns(filter, NO_PORTAL_COLUMNS)).toBe(filter);
    });

    it('набор задан, но всем не применяли — личный выбор главнее', () => {
        const filter = saved({ savedAt: BEFORE });
        expect(
            withPortalColumns(filter, { ...portal, forAllAt: null }),
        ).toBe(filter);
    });

    it.each([
        ['без даты (старая запись)', undefined, true],
        ['раньше «Применить всем»', BEFORE, true],
        ['с нечитаемой датой', 'вчера', true],
        ['позже «Применить всем»', AFTER, false],
    ])('выбор %s', (_, savedAt, follows) => {
        expect(followsPortalColumns(saved({ savedAt }), portal)).toBe(follows);
    });

    it('колонки берутся у портала, период и сотрудники — личные', () => {
        expect(withPortalColumns(saved({ savedAt: BEFORE }), portal)).toEqual(
            saved({
                savedAt: BEFORE,
                actions: ['presentation_done'],
                followsPortalColumns: true,
            }),
        );
    });

    it('колонки не выбирали — следует за порталом и после смены набора', () => {
        const filter = saved({ savedAt: AFTER, followsPortalColumns: true });
        expect(
            withPortalColumns(filter, { codes: [], forAllAt: null }).actions,
        ).toEqual([]);
        expect(withPortalColumns(filter, portal).actions).toEqual([
            'presentation_done',
        ]);
    });
});
