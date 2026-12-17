import { EnumPortalAppCode } from '@lib/portal-lib/store/app-settings';
import type { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { EventTagTitlesReader } from '../services/event-tag-titles.reader';
import { ReportViewSettingsReader } from '../services/report-view-settings.reader';

const EMPTY = {
    tasksOverdueEnabled: false,
    tagColumns: [],
    clientTypeSplit: [],
    clientTypeCommerceMerge: false,
    takenToWorkEnabled: false,
    takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
    sentToDecisionEnabled: false,
};

/** Настройки вида отчёта, меняющие состав колонок: только настоящее «да» включает. */
describe('ReportViewSettingsReader', () => {
    const readerWith = (
        values: Record<string, unknown>,
        titles: Record<string, string> = {},
    ) => {
        const appSettings = { resolve: jest.fn().mockResolvedValue(values) };
        const tagTitles = { read: jest.fn().mockResolvedValue(titles) };
        return {
            reader: new ReportViewSettingsReader(
                appSettings as unknown as PortalAppSettingsService,
                tagTitles as unknown as EventTagTitlesReader,
            ),
            appSettings,
            tagTitles,
        };
    };

    it('читает флаги из настроек kpi-sales портала', async () => {
        const { reader, appSettings, tagTitles } = readerWith({
            reportViewDueEnabled: true,
            reportViewDecisionCalls: true,
            reportViewTasksOverdue: true,
        });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            ...EMPTY,
            dueEnabled: true,
            decisionCallsEnabled: true,
            tasksOverdueEnabled: true,
        });
        expect(appSettings.resolve).toHaveBeenCalledWith(
            'a.bitrix24.ru',
            EnumPortalAppCode.kpiSales,
        );
        // Без подколонок признаков каталог признаков не читается.
        expect(tagTitles.read).not.toHaveBeenCalled();
    });

    it('«ИП, физлица, адвокаты — в коммерцию»: только настоящее «да» включает', async () => {
        const on = readerWith({
            reportViewClientTypeSplit: 'call_done',
            reportViewClientTypeCommerceMerge: true,
        });
        await expect(on.reader.read('a.bitrix24.ru')).resolves.toEqual(
            expect.objectContaining({
                clientTypeSplit: ['call_done'],
                clientTypeCommerceMerge: true,
            }),
        );
        const odd = readerWith({ reportViewClientTypeCommerceMerge: 'да' });
        await expect(odd.reader.read('a.bitrix24.ru')).resolves.toEqual(
            expect.objectContaining({ clientTypeCommerceMerge: false }),
        );
    });

    it('незаданное и чужой тип — выключено и пусто', async () => {
        const { reader } = readerWith({
            reportViewDecisionCalls: 'да',
            reportViewTagColumns: '{битый',
        });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            ...EMPTY,
            dueEnabled: false,
            decisionCallsEnabled: false,
        });
    });

    it('подколонки признаков — с названиями из каталога, нет названия — код', async () => {
        const { reader } = readerWith(
            {
                reportViewTagColumns: JSON.stringify([
                    { tag: 'law_forum', indicators: ['presentation_done'] },
                    { tag: 'other_tag', indicators: ['call_done'] },
                ]),
                reportViewClientTypeSplit:
                    'call_done,call_done__tag__law_forum,call_done',
            },
            { law_forum: 'Юрфорум' },
        );

        const view = await reader.read('a.bitrix24.ru');
        expect(view.tagColumns).toEqual([
            {
                tag: 'law_forum',
                indicators: ['presentation_done'],
                title: 'Юрфорум',
            },
            { tag: 'other_tag', indicators: ['call_done'], title: 'other_tag' },
        ]);
        expect(view.clientTypeSplit).toEqual([
            'call_done',
            'call_done__tag__law_forum',
        ]);
    });

    it('вид отчёта и планы по дням — одним чтением настроек; только настоящее «да» включает планы', async () => {
        const on = readerWith({ reportPlansByDay: true });
        const off = readerWith({ reportPlansByDay: 'true' });

        await expect(on.reader.readForReport('a.bitrix24.ru')).resolves.toEqual(
            expect.objectContaining({ plansByDay: true }),
        );
        await expect(
            off.reader.readForReport('a.bitrix24.ru'),
        ).resolves.toEqual(expect.objectContaining({ plansByDay: false }));
        expect(on.appSettings.resolve).toHaveBeenCalledTimes(1);
    });
});

describe('EventTagTitlesReader', () => {
    const readerWith = (resolve: jest.Mock) =>
        new EventTagTitlesReader({
            resolve,
        } as unknown as PortalAppSettingsService);

    it('названия — из каталога eventTags настроек «Звонков» плюс автоматические', async () => {
        const resolve = jest.fn().mockResolvedValue({
            eventTags: JSON.stringify([
                { code: 'law_forum', title: 'Юрфорум' },
            ]),
        });

        await expect(
            readerWith(resolve).read('a.bitrix24.ru'),
        ).resolves.toEqual({
            taken_to_work: 'Взят в работу',
            sent_to_decision: 'На решение',
            law_forum: 'Юрфорум',
        });
        expect(resolve).toHaveBeenCalledWith(
            'a.bitrix24.ru',
            EnumPortalAppCode.eventSales,
        );
    });

    it('настройки не читаются — только автоматические, отчёт не падает', async () => {
        const resolve = jest.fn().mockRejectedValue(new Error('db'));

        await expect(
            readerWith(resolve).read('a.bitrix24.ru'),
        ).resolves.toEqual({
            taken_to_work: 'Взят в работу',
            sent_to_decision: 'На решение',
        });
    });
});
