import { Logger } from '@nestjs/common';
import {
    REPORT_RECOUNT_RELEASE_SCRIPT,
    REPORT_RECOUNT_RELEASE_STALE_SCRIPT,
    REPORT_RECOUNT_RENEW_SCRIPT,
    ReportRecountMarkService,
} from '../cache/report-recount-mark.service';
import {
    REPORT_RECOUNT_GENERATION_TTL_MS,
    REPORT_RECOUNT_MARK_TTL_MS,
} from '../constants/report-queue.const';

const AT = {
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:k',
};
const MARK = 'kpi-report:recount:kpi-report:example.bitrix24.ru:v3:result:k';
const GENERATION =
    'kpi-report:recount-generation:kpi-report:example.bitrix24.ru:v3:result:k';
const TOKEN = 'kpi-report:v3:...:force';

/** Транзакция Redis: set по цепочке, затем exec. */
interface TransactionMock {
    set: jest.Mock<TransactionMock, unknown[]>;
    exec: jest.Mock<Promise<unknown[]>, []>;
}

const setup = (state: { exists?: number; generation?: string | null } = {}) => {
    const transaction: TransactionMock = {
        set: jest.fn<TransactionMock, unknown[]>(),
        exec: jest.fn(() => Promise.resolve([])),
    };
    transaction.set.mockImplementation(() => transaction);
    const client = {
        multi: jest.fn(() => transaction),
        eval: jest.fn(() => Promise.resolve(1)),
        exists: jest.fn(() => Promise.resolve(state.exists ?? 0)),
        get: jest.fn(() => Promise.resolve(state.generation ?? null)),
    };
    const service = new ReportRecountMarkService({
        getClient: () => client,
    } as never);
    return { service, client, transaction };
};

describe('ReportRecountMarkService: отметка «идёт пересчёт»', () => {
    afterEach(() => jest.restoreAllMocks());

    it('нажатие: отметка со значением-токеном и метка поколения одной транзакцией', async () => {
        const { service, transaction } = setup();
        const now = new Date('2026-12-15T10:00:00Z');
        await service.begin(AT, TOKEN, now);
        expect(transaction.set).toHaveBeenCalledWith(
            MARK,
            TOKEN,
            'PX',
            REPORT_RECOUNT_MARK_TTL_MS,
        );
        expect(transaction.set).toHaveBeenCalledWith(
            GENERATION,
            String(now.getTime()),
            'PX',
            REPORT_RECOUNT_GENERATION_TTL_MS,
        );
        expect(transaction.exec).toHaveBeenCalled();
        // TTL — на все попытки задачи пересчёта.
        expect(REPORT_RECOUNT_MARK_TTL_MS).toBe(2 * (15 * 60_000 + 30_000));
    });

    it('продление и снятие — только своей отметки (Lua по токену)', async () => {
        const { service, client } = setup();
        await service.renew(AT, TOKEN);
        await service.release(AT, TOKEN);
        expect(client.eval).toHaveBeenCalledWith(
            REPORT_RECOUNT_RENEW_SCRIPT,
            1,
            MARK,
            TOKEN,
            String(REPORT_RECOUNT_MARK_TTL_MS),
        );
        expect(client.eval).toHaveBeenCalledWith(
            REPORT_RECOUNT_RELEASE_SCRIPT,
            1,
            MARK,
            TOKEN,
        );
    });

    it('результат обычной задачи не итоговый: идёт пересчёт или нажатие позже её начала', async () => {
        const marked = setup({ exists: 1 });
        await expect(marked.service.supersedes(AT, 1_000)).resolves.toBe(true);

        const pressedLater = setup({ generation: '2000' });
        await expect(pressedLater.service.supersedes(AT, 1_000)).resolves.toBe(
            true,
        );

        const pressedEarlier = setup({ generation: '500' });
        await expect(
            pressedEarlier.service.supersedes(AT, 1_000),
        ).resolves.toBe(false);

        const never = setup();
        await expect(never.service.supersedes(AT, 1_000)).resolves.toBe(false);
    });

    it('сбой чтения — «отметки нет» (как раньше), warn', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, client } = setup();
        client.exists.mockRejectedValue(new Error('Redis недоступен'));
        await expect(service.isMarked(AT)).resolves.toBe(false);
        expect(warn).toHaveBeenCalled();
    });
});

describe('ReportRecountMarkService: снятие повисшей отметки', () => {
    it('одним Lua: токен и поколение, прочитанное до проверки', async () => {
        const { service, client } = setup({ generation: '1796900000000' });

        expect(await service.generationOf(AT)).toBe('1796900000000');
        await service.releaseStale(AT, TOKEN, '1796900000000');

        expect(client.get).toHaveBeenCalledWith(GENERATION);
        expect(client.eval).toHaveBeenCalledWith(
            REPORT_RECOUNT_RELEASE_STALE_SCRIPT,
            2,
            MARK,
            GENERATION,
            TOKEN,
            '1796900000000',
        );
    });

    it('метки поколения нет — сравнивается с пустой строкой; сбой Redis — без исключения', async () => {
        const { service, client } = setup();
        client.eval.mockRejectedValueOnce(new Error('redis down'));
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );

        await expect(
            service.releaseStale(AT, TOKEN, null),
        ).resolves.toBeUndefined();
        expect(client.eval).toHaveBeenCalledWith(
            REPORT_RECOUNT_RELEASE_STALE_SCRIPT,
            2,
            MARK,
            GENERATION,
            TOKEN,
            '',
        );
    });
});
