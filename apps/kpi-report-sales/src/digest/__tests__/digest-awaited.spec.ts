import 'reflect-metadata';
import type { Job } from 'bull';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { getCallContext, type CallContext } from '@lib/core/call-context';
import { CALL_CLASS } from '@lib/core/call-context';
import {
    KPI_DIGEST_CALL_OPERATION,
    KPI_DIGEST_CALL_SOURCES,
    KPI_DIGEST_OVERDUE_TTL_SECONDS,
    KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
} from '../constants/digest.const';
import { KpiDigestRequestDto } from '../dto/digest-request.dto';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import type { DigestGenerateOptions } from '../types/digest-generate-options.type';
import { KpiDigestQueueProcessor } from '../queue/digest.processor';
import { notifierFor } from '../../report/__tests__/fixtures/report-waiters.fixture';

const mockInit = jest.fn();
const mockGenerate = jest.fn<
    Promise<unknown>,
    [unknown, DigestGenerateOptions]
>();

jest.mock('../use-cases/digest.use-case', () => ({
    DigestUseCase: jest.fn().mockImplementation(() => ({
        init: mockInit,
        generate: mockGenerate,
    })),
}));

const DOMAIN = 'example.bitrix24.ru';

const createProcessor = () => {
    const recounts = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        supersedes: jest.fn(() => Promise.resolve(false)),
    };
    const ws = { sendToClient: jest.fn() };
    return new KpiDigestQueueProcessor(
        notifierFor(ws),
        { init: jest.fn() } as never,
        { guarded: jest.fn(() => ({})) } as never,
        { guarded: jest.fn(() => ({})) } as never,
        {} as never,
        {} as never,
        {} as never,
        recounts as never,
        { intervalOfDomain: jest.fn(() => Promise.resolve(0)) } as never,
        undefined as never,
    );
};

const digestJob = (extra: Partial<KpiDigestJob> = {}): Job<KpiDigestJob> =>
    ({
        id: 'digest:1',
        data: {
            domain: DOMAIN,
            filters: { kind: 'day', date: '2026-12-22', departament: [] },
            socketId: 'socket-1',
            requestKey: 'day|2026-12-22|all',
            resultKey: 'v1:result:2026-12-22:all',
            forceRefresh: false,
            ...extra,
        },
        attemptsMade: 0,
        opts: { attempts: 2 },
    }) as unknown as Job<KpiDigestJob>;

describe('KpiDigestQueueProcessor: «ждёт человек» и автообновление', () => {
    const seen: CallContext[] = [];

    beforeEach(() => {
        seen.length = 0;
        mockInit.mockReset().mockResolvedValue(undefined);
        mockGenerate.mockReset().mockImplementation(() => {
            seen.push({ ...getCallContext() });
            return Promise.resolve({ rows: [] });
        });
    });

    it('без autoRefresh: фоновый класс, источник и портал подписаны, «ждёт человек»', async () => {
        await createProcessor().handleDigest(digestJob());

        expect(seen).toEqual([
            {
                callClass: CALL_CLASS.background,
                source: KPI_DIGEST_CALL_SOURCES.person,
                operation: KPI_DIGEST_CALL_OPERATION,
                domain: DOMAIN,
                awaitedByPerson: true,
            },
        ]);
    });

    it('autoRefresh: true: обычный фон, паузы остаются', async () => {
        await createProcessor().handleDigest(digestJob({ autoRefresh: true }));

        expect(seen).toHaveLength(1);
        expect(seen[0].source).toBe(KPI_DIGEST_CALL_SOURCES.autoRefresh);
        expect(seen[0].callClass).toBe(CALL_CLASS.background);
        expect(seen[0].awaitedByPerson).toBeUndefined();
    });

    it('autoRefresh: false — то же, что без поля', async () => {
        await createProcessor().handleDigest(digestJob({ autoRefresh: false }));

        expect(seen[0].awaitedByPerson).toBe(true);
    });

    it('признак не протекает за пределы задачи', async () => {
        await createProcessor().handleDigest(digestJob());

        expect(getCallContext().awaitedByPerson).toBeUndefined();
    });
});

describe('KpiDigestQueueProcessor: свежесть копии и «Пересчитать»', () => {
    const build = (interval: number) => {
        const partitionCache = {
            get: jest.fn(() =>
                Promise.resolve({
                    at: new Date().toISOString(),
                    okAt: new Date().toISOString(),
                }),
            ),
            set: jest.fn(() => Promise.resolve()),
            guarded: jest.fn(() => ({})),
        };
        const recounts = {
            renew: jest.fn(() => Promise.resolve()),
            release: jest.fn(() => Promise.resolve()),
            supersedes: jest.fn(() => Promise.resolve(false)),
        };
        const processor = new KpiDigestQueueProcessor(
            notifierFor({ sendToClient: jest.fn() }),
            { init: jest.fn() } as never,
            { guarded: jest.fn(() => ({})) } as never,
            partitionCache as never,
            {} as never,
            {} as never,
            {} as never,
            recounts as never,
            {
                intervalOfDomain: jest.fn(() => Promise.resolve(interval)),
            } as never,
            undefined as never,
        );
        return {
            processor,
            partitionCache,
            get setCalls(): unknown[][] {
                return partitionCache.set.mock.calls as unknown[][];
            },
        };
    };

    beforeEach(() => {
        mockInit.mockReset().mockResolvedValue(undefined);
        mockGenerate.mockReset().mockResolvedValue({ rows: [] });
    });

    it('фон жив: keepToday и предельный возраст копии — два интервала', async () => {
        await build(15).processor.handleDigest(digestJob());
        expect(mockGenerate.mock.calls[0][1]).toMatchObject({
            keepToday: true,
            copyMaxAgeMs: 30 * 60_000,
        });
    });

    it('интервал 2 мин: предельный возраст не меньше 10 минут', async () => {
        await build(2).processor.handleDigest(digestJob());
        expect(mockGenerate.mock.calls[0][1]).toMatchObject({
            copyMaxAgeMs: 10 * 60_000,
        });
    });

    it('фон не жив (интервал 0): копии нет, предельного возраста нет', async () => {
        await build(0).processor.handleDigest(digestJob());
        const options = mockGenerate.mock.calls[0][1];
        expect(options.keepToday).toBe(false);
        expect(options.copyMaxAgeMs).toBeUndefined();
    });

    it('«Пересчитать» ставит отметку по порталу и дню для защиты фона; обычная — нет', async () => {
        const forced = build(15);
        await forced.processor.handleDigest(digestJob({ forceRefresh: true }));
        const stamp = forced.setCalls.find(
            call => call[1] === 'recount:2026-12-22',
        );
        expect(stamp?.[0]).toBe(DOMAIN);
        expect(typeof (stamp?.[2] as { at: unknown }).at).toBe('number');

        const regular = build(15);
        await regular.processor.handleDigest(digestJob());
        expect(regular.partitionCache.set).not.toHaveBeenCalled();
    });
});

describe('KpiDigestRequestDto.autoRefresh', () => {
    const base = {
        domain: DOMAIN,
        filters: { kind: 'day', date: '2026-12-22', departament: [] },
    };

    it('необязательное: запрос без поля валиден', async () => {
        const dto = plainToInstance(KpiDigestRequestDto, base);

        expect(await validate(dto)).toHaveLength(0);
        expect(dto.autoRefresh).toBeUndefined();
    });

    it('boolean принимается, не boolean — ошибка валидации', async () => {
        const ok = plainToInstance(KpiDigestRequestDto, {
            ...base,
            autoRefresh: true,
        });
        const bad = plainToInstance(KpiDigestRequestDto, {
            ...base,
            autoRefresh: 'yes',
        });

        expect(await validate(ok)).toHaveLength(0);
        const errors = await validate(bad);
        expect(errors.map(error => error.property)).toEqual(['autoRefresh']);
    });
});

describe('TTL «просрочено сейчас»', () => {
    it('30 минут; TTL части открытого дня не менялся', () => {
        expect(KPI_DIGEST_OVERDUE_TTL_SECONDS).toBe(30 * 60);
        expect(KPI_DIGEST_OPEN_DAY_TTL_SECONDS).toBe(120);
    });
});
