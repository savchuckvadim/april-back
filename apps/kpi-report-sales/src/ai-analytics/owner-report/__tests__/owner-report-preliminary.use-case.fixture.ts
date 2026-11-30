import { OwnerReportUseCase } from '../../domain/use-cases/owner-report.use-case';
import type { AiOwnerReportDto } from '../../dto/ai-owner-report.dto';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';

/**
 * Общее для тестов ручки отчёта собственнику (предварительный период):
 * ключи, ответ-заготовка, ручка с подменёнными зависимостями, запрос.
 */

export const DOMAIN = 'test.bitrix24.ru';
/** «Сегодня» 06.11.2026 по Москве: предварительный период — 1–5 ноября. */
export const NOW = new Date('2026-11-06T09:00:00Z');
export const CLOSED_KEY = buildOwnerReportKey(DOMAIN, 'month', '2026-11');
export const PRELIMINARY_KEY = buildOwnerReportKey(
    DOMAIN,
    'month',
    '2026-11',
    '2026-11-05',
);

/** Запрос суперпользователя вендора: предварительный отчёт разрешён. */
export const SUPER = { allowPreliminary: true } as const;

export const dto = (periodKey = '2026-11'): AiOwnerReportDto =>
    ({ kind: 'month', periodKey }) as AiOwnerReportDto;

export const makeUseCase = (
    options: {
        timeZone?: string;
        cached?: unknown;
        stored?: AiOwnerReportDto | null;
        /** Ключ джобы, которая «идёт» в очереди. */
        runningKey?: string;
    } = {},
) => {
    const settings = {
        load: jest.fn().mockResolvedValue({
            calendar: { timeZone: options.timeZone ?? 'Europe/Moscow' },
        }),
    };
    const cache = {
        getJson: jest.fn().mockResolvedValue(options.cached ?? null),
        setJson: jest.fn().mockResolvedValue(undefined),
    };
    const queue = {
        getJob: jest.fn((_queue: unknown, jobId: string) =>
            Promise.resolve(
                jobId === options.runningKey
                    ? { getState: () => Promise.resolve('active') }
                    : null,
            ),
        ),
        dispatch: jest.fn().mockResolvedValue({}),
    };
    const reader = {
        read: jest.fn().mockResolvedValue(options.stored ?? null),
    };
    const useCase = new OwnerReportUseCase(
        settings as never,
        cache as never,
        queue as never,
        reader as never,
    );
    return { useCase, cache, queue, reader };
};

export const request = (overrides: Record<string, unknown> = {}) =>
    ({
        domain: DOMAIN,
        requesterUserId: '447',
        kind: 'month',
        periodKey: '2026-11',
        ...overrides,
    }) as never;
