import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import { KPI_SHEET_TAB_MARKER_KEY } from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_LAYOUT_TEXT,
    kpiSheetErrorText,
} from '../constants/kpi-sheet-messages.const';
import { googleSerialDay } from '../lib/kpi-sheet-cells.util';
import { KpiSheetCheckService } from '../services/kpi-sheet-check.service';
import { KpiSheetTabService } from '../services/kpi-sheet-tab.service';
import { FakeSheetSession, fakeTab } from './fake-sheet-session.fixture';

const DOMAIN = 'alfacentr.bitrix24.ru';
const EMAIL = 'april-bitrix@april-kpi-report.iam.gserviceaccount.com';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const TAB = 'April: данные';
const marker = (owner: string) => ({
    metadataKey: KPI_SHEET_TAB_MARKER_KEY,
    metadataValue: owner,
});
/** Наш лист в раскладке: шапка постоянных колонок и одна строка дня. */
const OUR_CELLS = (): (string | number)[][] => [
    ['Ключ строки (служебная)', 'Дата', 'Менеджер'],
    ['sheet:key', 'sheet:day', 'sheet:manager'],
    ['2026-12-19|7', googleSerialDay('2026-12-19'), 'Анна'],
];

const setup = (
    options: {
        spreadsheet?: string;
        enabled?: boolean;
        storeEnabled?: boolean;
    } = {},
) => {
    const fake = new FakeSheetSession('KPI отдела продаж');
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve(
                resolveReportSheetSettings({
                    enabled: options.enabled ?? true,
                    spreadsheet: options.spreadsheet ?? SHEET_ID,
                    tabName: undefined,
                    todayHourly: false,
                    backfillDays: 3,
                }),
            ),
        ),
        dependencies: jest.fn(() =>
            Promise.resolve({
                storeEnabled: options.storeEnabled ?? true,
                plansByDay: true,
            }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const client = {
        open: jest.fn(() => fake.asSession()),
        serviceAccount: jest.fn(() =>
            Promise.resolve({
                present: true,
                clientEmail: EMAIL,
                problem: null,
            }),
        ),
        viaProxy: jest.fn(() => false),
    };
    const service = new KpiSheetCheckService(
        settings as never,
        portals as never,
        client as never,
        new KpiSheetTabService(),
    );
    return { service, fake, client };
};

describe('KpiSheetCheckService', () => {
    it('листа нет — создаётся, пробная запись в служебную ячейку проходит', async () => {
        const { service, fake } = setup();
        const result = await service.check(DOMAIN);
        expect(result).toEqual(
            expect.objectContaining({
                ok: true,
                errorCode: null,
                fileTitle: 'KPI отдела продаж',
                tabName: 'April: данные',
                tabExisted: false,
                tabCreated: true,
                tabAdopted: false,
                probeWritten: true,
                serviceAccountEmail: EMAIL,
                notes: [],
            }),
        );
        expect(result.message).toContain('создан');
        expect(fake.tab(TAB).cells[1][0]).toBe('sheet:key');
        expect(fake.tab(TAB).metadata).toEqual([marker(DOMAIN)]);
        expect(fake.calls).toEqual(['get', 'addSheet', 'batchUpdateValues']);
    });

    it('лист есть — без создания, проверка кода ключа и пробная запись', async () => {
        const { service, fake } = setup();
        await service.check(DOMAIN);
        fake.calls.length = 0;
        const result = await service.check(DOMAIN);
        expect(result).toEqual(
            expect.objectContaining({
                ok: true,
                tabExisted: true,
                tabCreated: false,
            }),
        );
        expect(fake.calls).toEqual(['get', 'batchGet', 'batchUpdateValues']);
    });

    it('колонку ключей сдвинули — отказ без записи', async () => {
        const { service, fake } = setup();
        await service.check(DOMAIN);
        fake.tab('April: данные').cells[1][0] = 'sheet:day';
        fake.calls.length = 0;
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.errorCode).toBe('layout_broken');
        expect(result.message).toBe(KPI_SHEET_LAYOUT_TEXT.shifted);
        expect(result.probeWritten).toBe(false);
        expect(fake.calls).not.toContain('batchUpdateValues');
    });

    it('наш лист без метки — принимается: метка, пробная запись только в A2', async () => {
        const { service, fake } = setup();
        fake.tabs.push(fakeTab(5, TAB, OUR_CELLS()));
        const result = await service.check(DOMAIN);
        expect(result).toEqual(
            expect.objectContaining({
                ok: true,
                tabExisted: true,
                tabCreated: false,
                tabAdopted: true,
                probeWritten: true,
            }),
        );
        expect(result.message).toContain('принят как наш');
        expect(fake.tab(TAB).metadata).toEqual([marker(DOMAIN)]);
        expect(fake.tab(TAB).cells).toEqual(OUR_CELLS());
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchUpdate',
            'batchUpdateValues',
        ]);
    });

    it('пустой лист без метки — принимается, пробная запись — подпись и код ключа (A1:A2)', async () => {
        const { service, fake } = setup();
        fake.tabs.push(fakeTab(5, TAB));
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(true);
        expect(result.tabAdopted).toBe(true);
        expect(fake.tab(TAB).cells).toEqual([
            ['Ключ строки (служебная)'],
            ['sheet:key'],
        ]);
    });

    it('чужой непустой лист с тем же названием — отказ «лист не наш», ничего не пишется', async () => {
        const { service, fake } = setup();
        const cells = [['Менеджер', 'Звонки'], [], ['Иванова', 12]];
        fake.tabs.push(fakeTab(5, TAB, cells));
        const result = await service.check(DOMAIN);
        expect(result).toEqual(
            expect.objectContaining({
                ok: false,
                errorCode: 'layout_broken',
                message: KPI_SHEET_LAYOUT_TEXT.foreignTab,
                tabExisted: true,
                tabAdopted: false,
                probeWritten: false,
            }),
        );
        expect(fake.tab(TAB).cells).toEqual(cells);
        expect(fake.tab(TAB).metadata).toEqual([]);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('лист с меткой другого портала — отказ без записи', async () => {
        const { service, fake } = setup();
        fake.tabs.push(
            fakeTab(5, TAB, OUR_CELLS(), [marker('gsirk.bitrix24.ru')]),
        );
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.errorCode).toBe('other_portal');
        expect(result.message).toBe(kpiSheetErrorText('other_portal', EMAIL));
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('строки отсортированы без колонки A — отказ п. 21 без записи', async () => {
        const { service, fake } = setup();
        const cells = OUR_CELLS();
        cells[2][1] = googleSerialDay('2026-12-25');
        fake.tabs.push(fakeTab(5, TAB, cells, [marker(DOMAIN)]));
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.errorCode).toBe('layout_broken');
        expect(result.message).toBe(KPI_SHEET_LAYOUT_TEXT.detachedRows);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it.each([
        [
            GOOGLE_SHEETS_ERROR.forbidden,
            403,
            `дайте адресу ${EMAIL} права «Редактор»`,
        ],
        [GOOGLE_SHEETS_ERROR.notFound, 404, 'ссылка неверна или файл удалён'],
        [GOOGLE_SHEETS_ERROR.keyMissing, null, 'Ключа Google на сервере нет'],
        [GOOGLE_SHEETS_ERROR.network, null, 'Нет связи с Google'],
    ])('%s — ok = false, текст по-русски', async (code, status, text) => {
        const { service, fake } = setup();
        jest.spyOn(fake, 'getSpreadsheet').mockRejectedValue(
            new GoogleSheetsError(code, 'сбой', status),
        );
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.errorCode).toBe(code);
        expect(result.message).toContain(text);
        expect(result.message).not.toMatch(/HTTP|403|404/);
    });

    it('пробная запись не прошла (права «Читатель») — 403 ловится сразу', async () => {
        const { service, fake } = setup();
        jest.spyOn(fake, 'batchUpdateValues').mockRejectedValue(
            new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.forbidden,
                'нет прав',
                403,
            ),
        );
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.tabCreated).toBe(true);
        expect(result.probeWritten).toBe(false);
        expect(result.message).toContain('«Редактор»');
    });

    it('таблица не задана — в Google не ходит; предупреждения по настройкам', async () => {
        const { service, client } = setup({
            spreadsheet: 'не ссылка',
            enabled: false,
            storeEnabled: false,
        });
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(false);
        expect(result.errorCode).toBe('not_configured');
        expect(client.open).not.toHaveBeenCalled();
        expect(result.notes).toHaveLength(2);
    });

    it('наш лист: шапку стёрли, строки с ключами есть — отказ «шапку стёрли», в A1:A2 ничего не пишется', async () => {
        const { service, fake } = setup();
        const cells = [
            [],
            [],
            ['2026-12-19|7', googleSerialDay('2026-12-19'), 'Анна'],
        ];
        fake.tabs.push(fakeTab(5, TAB, cells, [marker(DOMAIN)]));
        const result = await service.check(DOMAIN);
        expect(result).toEqual(
            expect.objectContaining({
                ok: false,
                errorCode: 'layout_broken',
                message: KPI_SHEET_LAYOUT_TEXT.headerErased,
                probeWritten: false,
            }),
        );
        expect(fake.tab(TAB).cells).toEqual(cells);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('наш лист очищен целиком — пробная запись A1:A2 после чтения всего листа', async () => {
        const { service, fake } = setup();
        fake.tabs.push(fakeTab(5, TAB, [], [marker(DOMAIN)]));
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(true);
        expect(result.tabAdopted).toBe(false);
        expect(fake.tab(TAB).cells).toEqual([
            ['Ключ строки (служебная)'],
            ['sheet:key'],
        ]);
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdateValues',
        ]);
    });

    it('на нашем листе удалили «Дата» — проверка проходит (сверка строк пропущена), пишется только A2', async () => {
        const { service, fake } = setup();
        const cells = [
            ['Ключ строки (служебная)', 'Менеджер', 'Наборов'],
            ['sheet:key', 'sheet:manager', 'call:all'],
            ['2026-12-19|7', 'Анна', 5],
        ];
        fake.tabs.push(fakeTab(5, TAB, cells, [marker(DOMAIN)]));
        const result = await service.check(DOMAIN);
        expect(result.ok).toBe(true);
        expect(fake.tab(TAB).cells).toEqual(cells);
        expect(fake.calls).toEqual(['get', 'batchGet', 'batchUpdateValues']);
    });
});
