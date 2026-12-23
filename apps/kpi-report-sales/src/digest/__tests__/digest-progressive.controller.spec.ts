import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ReportResultEnvelope } from '../../report';
import { KpiDigestController } from '../controllers/digest.controller';
import { KpiDigestRequestDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import { DIGEST_DAY, digestFilters } from './digest-use-case.fixture';
import {
    MemoryReportWaiters,
    notifierFor,
} from '../../report/__tests__/fixtures/report-waiters.fixture';

/**
 * Контроллер дайджеста по частям: конверт `partial` отдаётся только запросу
 * с `progressive` (и расчёт при этом ставится — Bull не удвоит идущий);
 * запрос без флага (старый фронт) получает `queued`, как пока итога нет;
 * итог и ошибка — как раньше; «Пересчитать» сносит и промежуточный.
 */

const DOMAIN = 'example.bitrix24.ru';
const RESULT_KEY = `v1:result:${DIGEST_DAY}:42`;
const REQUEST_KEY = `day|${DIGEST_DAY}|${DIGEST_DAY}|42`;

const data = { generatedAt: '2026-12-23T09:19:02.000Z' } as KpiDigestReportDto;

function setup(envelope: ReportResultEnvelope<KpiDigestReportDto> | null) {
    const jobs = {
        schedule: jest.fn<Promise<void>, [{ data: KpiDigestJob }]>(() =>
            Promise.resolve(),
        ),
    };
    const resultCache = {
        getEnvelope: jest.fn(() => Promise.resolve(envelope)),
        drop: jest.fn(() => Promise.resolve()),
    };
    const waiters = new MemoryReportWaiters();
    const controller = new KpiDigestController(
        jobs as never,
        resultCache as never,
        {} as never,
        notifierFor({ sendToClient: jest.fn() }, waiters),
    );
    const request = (extra: Partial<KpiDigestRequestDto> = {}) =>
        controller.getDigest({
            domain: DOMAIN,
            filters: digestFilters(['42']),
            socketId: 'socket-1',
            ...extra,
        });
    return { jobs, resultCache, request, waiters };
}

const partialEnvelope: ReportResultEnvelope<KpiDigestReportDto> = {
    status: 'partial',
    data,
    generatedAt: data.generatedAt,
};

describe('KpiDigestController: промежуточный конверт', () => {
    it('с progressive — status partial с данными; расчёт ставится с тем же флагом', async () => {
        const { jobs, request } = setup(partialEnvelope);

        await expect(request({ progressive: true })).resolves.toEqual({
            status: 'partial',
            data,
            requestKey: REQUEST_KEY,
        });
        expect(jobs.schedule).toHaveBeenCalledTimes(1);
        expect(jobs.schedule.mock.calls[0][0].data).toMatchObject({
            resultKey: RESULT_KEY,
            progressive: true,
        });
    });

    it('без progressive (старый фронт) — queued, как пока итога нет', async () => {
        const { jobs, request } = setup(partialEnvelope);

        await expect(request()).resolves.toEqual({
            status: 'queued',
            requestKey: REQUEST_KEY,
        });
        expect(jobs.schedule).toHaveBeenCalledTimes(1);
        expect(jobs.schedule.mock.calls[0][0].data.progressive).toBe(false);
    });

    it('итог — ready без постановки при любом флаге', async () => {
        for (const progressive of [true, false]) {
            const { jobs, request } = setup({
                status: 'ready',
                data,
                generatedAt: data.generatedAt,
            });
            await expect(request({ progressive })).resolves.toEqual({
                status: 'ready',
                data,
                requestKey: REQUEST_KEY,
            });
            expect(jobs.schedule).not.toHaveBeenCalled();
        }
    });

    it('«Пересчитать» с progressive — конверт сносится (и промежуточный), ответ queued', async () => {
        const { resultCache, request } = setup(partialEnvelope);

        await expect(
            request({ progressive: true, forceRefresh: true }),
        ).resolves.toEqual({ status: 'queued', requestKey: REQUEST_KEY });
        expect(resultCache.drop).toHaveBeenCalledWith(
            'kpi-digest',
            DOMAIN,
            RESULT_KEY,
        );
        expect(resultCache.getEnvelope).not.toHaveBeenCalled();
    });

    it('«готово» всем вкладкам: сокет запроса без итога — в набор ждущих ключа; итог из кэша — без записи', async () => {
        const at = { app: 'kpi-digest', domain: DOMAIN, resultKey: RESULT_KEY };
        const waiting = setup(partialEnvelope);
        await waiting.request({ progressive: true });
        expect([...waiting.waiters.of(at)]).toEqual(['socket-1']);

        const ready = setup({
            status: 'ready',
            data,
            generatedAt: data.generatedAt,
        });
        await ready.request({ progressive: true });
        expect(ready.waiters.add).not.toHaveBeenCalled();
    });
});

describe('KpiDigestRequestDto.progressive', () => {
    const base = {
        domain: DOMAIN,
        filters: { kind: 'day', date: DIGEST_DAY, departament: [] },
    };

    it('необязательное; boolean принимается, не boolean — ошибка валидации', async () => {
        const none = plainToInstance(KpiDigestRequestDto, base);
        const ok = plainToInstance(KpiDigestRequestDto, {
            ...base,
            progressive: true,
        });
        const bad = plainToInstance(KpiDigestRequestDto, {
            ...base,
            progressive: 'yes',
        });

        expect(await validate(none)).toHaveLength(0);
        expect(none.progressive).toBeUndefined();
        expect(await validate(ok)).toHaveLength(0);
        const errors = await validate(bad);
        expect(errors.map(error => error.property)).toEqual(['progressive']);
    });
});
