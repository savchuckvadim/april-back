import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import {
    KPI_SHEET_NEW_TAB_GRID,
    KPI_SHEET_TAB_MARKER_KEY,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LAYOUT_TEXT,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import { KpiSheetTabService } from '../services/kpi-sheet-tab.service';
import { FakeSheetSession, fakeTab } from './fake-sheet-session.fixture';

const TAB = 'April: данные';
const OWNER = 'alfacentr.bitrix24.ru';
const marker = (owner: string) => ({
    metadataKey: KPI_SHEET_TAB_MARKER_KEY,
    metadataValue: owner,
});

const markerRequest = {
    createDeveloperMetadata: {
        developerMetadata: {
            ...marker(OWNER),
            location: { sheetId: 5 },
            visibility: 'DOCUMENT',
        },
    },
};

describe('KpiSheetTabService', () => {
    it('чужие листы не трогаются: ищем по точному имени; новый лист — с меткой портала и закреплением A–C', async () => {
        const fake = new FakeSheetSession();
        await fake.addSheet({ title: 'Лист Дарьи' });
        await fake.addSheet({ title: 'april: данные' });
        const service = new KpiSheetTabService();
        expect((await service.find(fake.asSession(), TAB)).tab).toBeNull();
        const tab = await service.ensure(fake.asSession(), TAB, OWNER);
        expect(tab).toEqual(
            expect.objectContaining({ created: true, owner: OWNER }),
        );
        expect(fake.tabs.map(item => item.properties.title)).toEqual([
            'Лист Дарьи',
            'april: данные',
            TAB,
        ]);
        expect(fake.tab('Лист Дарьи').cells).toEqual([]);
        expect(fake.tab(TAB).metadata).toEqual([marker(OWNER)]);
        expect(fake.tab(TAB).properties.gridProperties).toEqual(
            expect.objectContaining({ ...KPI_SHEET_NEW_TAB_GRID }),
        );
        // Найденный повторно — с меткой из файла.
        const found = await service.find(fake.asSession(), TAB);
        expect(found.tab?.owner).toBe(OWNER);
    });

    it('лист появился между чтением и созданием («уже есть») — берётся найденный', async () => {
        const fake = new FakeSheetSession();
        const service = new KpiSheetTabService();
        jest.spyOn(fake, 'addSheet').mockImplementationOnce(() => {
            fake.tabs.push(fakeTab(77, TAB, [], [marker(OWNER)]));
            return Promise.reject(
                new GoogleSheetsError(
                    GOOGLE_SHEETS_ERROR.badRequest,
                    'A sheet with the name already exists',
                    400,
                ),
            );
        });
        const tab = await service.ensure(fake.asSession(), TAB, OWNER);
        expect(tab).toEqual(
            expect.objectContaining({
                sheetId: 77,
                created: false,
                owner: OWNER,
            }),
        );
    });

    describe('claim: можно ли писать лист', () => {
        const setup = (
            cells: (string | number)[][],
            metadata: ReturnType<typeof marker>[] = [],
        ) => {
            const fake = new FakeSheetSession();
            fake.tabs.push(fakeTab(5, TAB, cells, metadata));
            const service = new KpiSheetTabService();
            const session = fake.asSession();
            const claim = async () => {
                const { tab } = await service.find(session, TAB);
                if (!tab) throw new Error('нет листа');
                const header = cells.slice(0, 2);
                const keys = cells.slice(2).map(row => row.slice(0, 3));
                fake.calls.length = 0;
                return service.claim(session, tab, OWNER, header, keys);
            };
            return { fake, claim };
        };

        it('метка нашего портала и шапка есть — писать можно, запросов и чтений нет', async () => {
            const { fake, claim } = setup(
                [['Ключ'], ['sheet:key'], ['2026-12-19|7']],
                [marker(OWNER)],
            );
            await expect(claim()).resolves.toEqual({
                requests: [],
                empty: false,
            });
            expect(fake.calls).toEqual([]);
        });

        it('наш лист совсем пуст (клиент очистил всё) — писать можно с нуля, после чтения всего листа', async () => {
            const { fake, claim } = setup([], [marker(OWNER)]);
            await expect(claim()).resolves.toEqual({
                requests: [],
                empty: true,
            });
            expect(fake.calls).toEqual(['batchGet']);
        });

        it('наш лист: строки 1–2 пусты, а строки с ключами есть — стоп «шапку стёрли», без чтений', async () => {
            const { fake, claim } = setup(
                [[], [], ['2026-12-19|7', 46375, 'Анна', 5]],
                [marker(OWNER)],
            );
            const error = await claim().catch((e: unknown) => e);
            expect(error).toBeInstanceOf(KpiSheetError);
            expect((error as KpiSheetError).code).toBe(
                KPI_SHEET_ERROR.layoutBroken,
            );
            expect((error as KpiSheetError).adminText).toBe(
                KPI_SHEET_LAYOUT_TEXT.headerErased,
            );
            expect(fake.calls).toEqual([]);
        });

        it('наш лист: шапки и ключей нет, но данные ниже есть — тоже «шапку стёрли»', async () => {
            const { claim } = setup(
                [[], [], [], ['', 46375, 'Анна']],
                [marker(OWNER)],
            );
            const error = await claim().catch((e: unknown) => e);
            expect((error as KpiSheetError).adminText).toBe(
                KPI_SHEET_LAYOUT_TEXT.headerErased,
            );
        });

        it('метка другого портала — other_portal', async () => {
            const { claim } = setup(
                [['Ключ'], ['sheet:key']],
                [marker('gsirk.bitrix24.ru')],
            );
            const error = await claim().catch((e: unknown) => e);
            expect(error).toBeInstanceOf(KpiSheetError);
            expect((error as KpiSheetError).code).toBe(
                KPI_SHEET_ERROR.otherPortal,
            );
        });

        it('без метки, A2 — код ключа (наш лист до меток) — принять: запрос метки, без чтений', async () => {
            const { fake, claim } = setup([
                ['Ключ строки (служебная)', 'Дата'],
                ['sheet:key', 'sheet:day'],
                ['2026-12-19|7', 46375],
            ]);
            await expect(claim()).resolves.toEqual({
                requests: [markerRequest],
                empty: false,
            });
            expect(fake.calls).toEqual([]);
        });

        it('без метки и совсем пуст — принять после чтения всего листа', async () => {
            const { fake, claim } = setup([]);
            await expect(claim()).resolves.toEqual({
                requests: [markerRequest],
                empty: true,
            });
            expect(fake.calls).toEqual(['batchGet']);
        });

        it('без метки: шапки и ключей нет, но ниже данные клиента — не наш', async () => {
            const { claim } = setup([[], [], [], ['', '', '', 'итого', 15]]);
            const error = await claim().catch((e: unknown) => e);
            expect((error as KpiSheetError).code).toBe(
                KPI_SHEET_ERROR.layoutBroken,
            );
            expect((error as KpiSheetError).adminText).toBe(
                KPI_SHEET_LAYOUT_TEXT.foreignTab,
            );
        });

        it('без метки, шапка клиента и пустая A2 — не наш, ничего не читается и не пишется', async () => {
            const { fake, claim } = setup([['Менеджер', 'Звонки'], []]);
            const error = await claim().catch((e: unknown) => e);
            expect((error as KpiSheetError).adminText).toBe(
                KPI_SHEET_LAYOUT_TEXT.foreignTab,
            );
            expect(fake.calls).toEqual([]);
        });
    });
});
