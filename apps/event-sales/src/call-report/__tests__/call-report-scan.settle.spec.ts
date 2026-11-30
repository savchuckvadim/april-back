import { Logger } from '@nestjs/common';
import { VoximplantCallsService } from '../services/voximplant-calls.service';
import { activityOf, DOMAIN, makeScanDeps, row } from './call-scan.fixture';

jest.mock('../services/voximplant-calls.service');

const MockedVoximplant = VoximplantCallsService as jest.MockedClass<
    typeof VoximplantCallsService
>;

/** Звонок закончился `minutesAgo` минут назад и шёл `durationSec` секунд. */
const endedAgo = (id: number, minutesAgo: number, durationSec = 120) =>
    row(id, {
        CALL_DURATION: durationSec,
        CALL_START_DATE: new Date(
            Date.now() - minutesAgo * 60_000 - durationSec * 1000,
        ).toISOString(),
    });

const settle = (minutes: number) => ({
    CALL_SCAN_CLIENT_CARD_MODE: 'off',
    CALL_SCAN_SETTLE_MINUTES: String(minutes),
});

describe('CallReportScanUseCase: выдержка после конца звонка', () => {
    afterEach(() => jest.clearAllMocks());

    it('закончился 2 минуты назад при выдержке 10 — пропуск без запросов к Битриксу, счётчик skippedTooFresh', async () => {
        const { useCase, dispatcher, store, getAllFresh } = makeScanDeps(
            MockedVoximplant,
            { rows: [endedAgo(101, 2)], settings: settle(10) },
        );
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedTooFresh).toBe(1);
        expect(result.enqueued).toBe(0);
        expect(getAllFresh).not.toHaveBeenCalled();
        expect(store.claimQueued).not.toHaveBeenCalled();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('закончился 15 минут назад — берётся как раньше', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 15)],
            settings: settle(10),
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedTooFresh).toBe(0);
        expect(result.enqueued).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('выдержка 0 — выключена: только что закончившийся звонок берётся сразу, поведение прежнее', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 0, 60)],
            settings: settle(0),
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedTooFresh).toBe(0);
        expect(result.enqueued).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('свежий звонок не мешает остальным: пропущенный возьмётся следующим обходом', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 3), endedAgo(102, 30)],
            settings: settle(10),
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedTooFresh).toBe(1);
        expect(result.enqueued).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-transcribe',
            expect.objectContaining({ activityId: 102 }),
            expect.any(String),
            expect.anything(),
        );
    });

    it('без сервиса настроек (по умолчанию) выдержка 10 минут', async () => {
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 4)],
        });
        expect((await useCase.execute(DOMAIN)).skippedTooFresh).toBe(1);
    });

    it('уже обработанный звонок остаётся «уже обработан», а не «слишком свежий»', async () => {
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 1)],
            busy: [`${DOMAIN}:101`],
            settings: settle(10),
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.alreadyProcessed).toBe(1);
        expect(result.skippedTooFresh).toBe(0);
    });

    it('строка журнала печатает «слишком свежих»', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [endedAgo(101, 2), endedAgo(102, 2)],
            settings: settle(10),
        });
        await useCase.execute(DOMAIN);
        const line = log.mock.calls
            .map(call => String(call[0]))
            .find(text => text.startsWith('Скан '));
        expect(line).toContain('слишком свежих 2');
        log.mockRestore();
    });
});

describe('CallReportScanUseCase: звонки, остановленные заглушками портала', () => {
    afterEach(() => jest.clearAllMocks());

    it('звонок, у которого заглушек набралось на лимит, не берётся: считается уже обработанным', async () => {
        const { useCase, dispatcher, store, getAllFresh, stubGuard } =
            makeScanDeps(MockedVoximplant, {
                rows: [row(101), row(102)],
                stubExhausted: [`${DOMAIN}:101`],
                activityById: { 102: activityOf(2) },
            });
        const result = await useCase.execute(DOMAIN);
        expect(stubGuard?.exhaustedKeys).toHaveBeenCalledWith([
            `${DOMAIN}:101`,
            `${DOMAIN}:102`,
        ]);
        expect(result.alreadyProcessed).toBe(1);
        expect(result.enqueued).toBe(1);
        expect(getAllFresh).toHaveBeenCalledTimes(1);
        expect(store.claimQueued).toHaveBeenCalledTimes(1);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('строка в статусе error без набранных заглушек берётся сканером снова (бронь error → queued)', async () => {
        // Сканер видит error как «не занят»: фильтр занятых его не возвращает.
        const { useCase, store, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            stubExhausted: [],
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(1);
        expect(store.claimQueued).toHaveBeenCalledWith(
            expect.objectContaining({ dedupKey: `${DOMAIN}:101` }),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });
});
