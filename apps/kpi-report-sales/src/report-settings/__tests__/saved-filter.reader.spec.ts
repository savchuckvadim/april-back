import type { PortalViewReader } from '../../portal-view/portal-view.reader';
import {
    EReportFilterDateMode,
    SavedReportFilterDto,
} from '../dto/report-filter.dto';
import type { ReportSettingsService } from '../report-settings.service';
import { SavedFilterReader } from '../saved-filter.reader';

const DOMAIN = 'alfacentr.bitrix24.ru';
const FILTER: SavedReportFilterDto = {
    version: 2,
    actions: ['call_done'],
    dates: { mode: EReportFilterDateMode.month },
    selection: null,
    legacyUserIds: null,
    savedAt: '2026-12-20T08:00:00.000Z',
};

const setup = (
    filter: SavedReportFilterDto | null,
    view: object | Error,
): SavedFilterReader => {
    const read =
        view instanceof Error
            ? jest.fn().mockRejectedValue(view)
            : jest.fn().mockResolvedValue(view);
    return new SavedFilterReader(
        {
            getFilter: jest.fn().mockResolvedValue(filter),
        } as unknown as ReportSettingsService,
        { read } as unknown as PortalViewReader,
    );
};

describe('SavedFilterReader — фильтр при открытии отчёта', () => {
    const view = {
        defaultColumns: ['presentation_done'],
        columnsForAllAt: '2026-12-28T10:00:00.000Z',
    };

    it('фильтра нет — колонки портала отдельным полем', async () => {
        await expect(setup(null, view).read(DOMAIN, 1)).resolves.toEqual({
            filter: null,
            defaultActions: ['presentation_done'],
        });
    });

    it('набор применили всем — старый личный выбор уступает', async () => {
        const { filter } = await setup(FILTER, view).read(DOMAIN, 1);
        expect(filter).toMatchObject({
            actions: ['presentation_done'],
            followsPortalColumns: true,
            dates: FILTER.dates,
        });
    });

    it('настройки портала не прочитались — фильтр отдаётся как сохранён', async () => {
        await expect(
            setup(FILTER, new Error('Redis')).read(DOMAIN, 1),
        ).resolves.toEqual({ filter: FILTER, defaultActions: [] });
    });
});
