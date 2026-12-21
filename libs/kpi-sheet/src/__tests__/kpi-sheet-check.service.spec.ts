import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import { KpiSheetCheckService } from '../services/kpi-sheet-check.service';
import { KpiSheetTabService } from '../services/kpi-sheet-tab.service';
import { FakeSheetSession } from './fake-sheet-session.fixture';

const DOMAIN = 'alfacentr.bitrix24.ru';
const EMAIL = 'april-bitrix@april-kpi-report.iam.gserviceaccount.com';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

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
                probeWritten: true,
                serviceAccountEmail: EMAIL,
                notes: [],
            }),
        );
        expect(result.message).toContain('создан');
        expect(fake.tab('April: данные').cells[1][0]).toBe('sheet:key');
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
        expect(result.probeWritten).toBe(false);
        expect(fake.calls).not.toContain('batchUpdateValues');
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
});
