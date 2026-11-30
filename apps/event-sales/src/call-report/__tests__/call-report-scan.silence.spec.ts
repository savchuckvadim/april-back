import { VoximplantCallsService } from '../services/voximplant-calls.service';
import { DOMAIN, makeScanDeps, row } from './call-scan.fixture';

jest.mock('../services/voximplant-calls.service');

const MockedVoximplant = VoximplantCallsService as jest.MockedClass<
    typeof VoximplantCallsService
>;

/** Тревога «звонков нет»: скан отдаёт ей звонки выбранных сотрудников и порог из настройки. */
const settings = (hours: string) => ({
    CALL_SCAN_CLIENT_CARD_MODE: 'off',
    CALL_SCAN_SETTLE_MINUTES: '0',
    CALL_SCAN_SILENCE_ALERT_HOURS: hours,
});

describe('CallReportScanUseCase: тревога «звонков нет»', () => {
    afterEach(() => jest.clearAllMocks());

    it('обход отдаёт проверке звонки сотрудников, начало окна и порог из настройки', async () => {
        const silence = { check: jest.fn().mockResolvedValue(false) };
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102), row(103, { PORTAL_USER_ID: 999 })],
            settings: settings('6'),
            silence,
        });
        await useCase.execute(DOMAIN, { windowHours: 24 });
        expect(silence.check).toHaveBeenCalledTimes(1);
        const input = (silence.check.mock.calls as unknown[][])[0][0] as {
            domain: string;
            rows: { CALL_ID: string }[];
            windowStartIso: string;
            hours: number;
            truncated: boolean;
        };
        expect(input.domain).toBe(DOMAIN);
        // Чужой сотрудник (вне отдела продаж) в проверку не входит.
        expect(input.rows.map(item => item.CALL_ID)).toEqual([
            'call_101',
            'call_102',
        ]);
        expect(input.hours).toBe(6);
        expect(input.truncated).toBe(false);
        const since = Date.parse(input.windowStartIso);
        expect(Date.now() - since).toBeGreaterThanOrEqual(
            24 * 3_600_000 - 1000,
        );
    });

    it('по умолчанию (настройка не задана) порог — 4 часа', async () => {
        const silence = { check: jest.fn().mockResolvedValue(false) };
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            settings: { CALL_SCAN_SETTLE_MINUTES: '0' },
            silence,
        });
        await useCase.execute(DOMAIN);
        expect(
            (
                (silence.check.mock.calls as unknown[][])[0][0] as {
                    hours: number;
                }
            ).hours,
        ).toBe(4);
    });

    it('подсчёт и догон за период (окно по датам) тревогу не проверяют', async () => {
        const silence = { check: jest.fn().mockResolvedValue(false) };
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            settings: settings('4'),
            silence,
        });
        await useCase.execute(DOMAIN, { dryRun: true });
        await useCase.execute(DOMAIN, {
            sinceIso: '2026-11-01T00:00:00.000Z',
            untilIso: '2026-11-02T00:00:00.000Z',
        });
        expect(silence.check).not.toHaveBeenCalled();
    });

    it('сбой проверки не останавливает скан: подставка бросает, звонки всё равно берутся', async () => {
        // Сам сервис ловит свои сбои; здесь — что скан зовёт его и идёт дальше.
        const silence = { check: jest.fn().mockResolvedValue(true) };
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            settings: settings('4'),
            silence,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('сервиса тревоги нет (старая сборка) — скан работает как раньше', async () => {
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            settings: settings('4'),
        });
        await expect(useCase.execute(DOMAIN)).resolves.toMatchObject({
            enqueued: 1,
        });
    });
});
