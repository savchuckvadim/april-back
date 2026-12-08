/**
 * Сервис расхода на распознавание с подменённой базой, настройками цен,
 * лимитами и счётчиком отправок — для спек расхода.
 */
import type { VendorSettingsReader } from '@lib/vendor-settings';
import type {
    SpendAggregateRow,
    SpendCallRow,
    SpendGroupBy,
    SpendSlice,
    TranscriptionSpendRepository,
} from '../repository/transcription-spend.repository';
import { TranscriptionSpendService } from '../services/transcription-spend.service';
import { TranscriptionPriceService } from '../services/transcription-price.service';
import type { YandexSubmissionDay } from '../lib/yandex-submission-stats.util';

export const NOW = new Date('2026-11-13T12:00:00Z');

export const row = (
    key: string,
    provider: string,
    calls: number,
    sec: number,
    label: string | null = null,
): SpendAggregateRow => ({
    key,
    label,
    provider,
    calls,
    knownSec: sec,
    billedSec: sec,
    unknownCalls: 0,
});

export function setupSpendService(options: {
    byGroup?: Partial<Record<SpendGroupBy, SpendAggregateRow[]>>;
    previous?: SpendAggregateRow[];
    calls?: SpendCallRow[];
    price?: string | null | Error;
    /** Цена минуты Cloud.ru из настроек; не задана — по умолчанию. */
    cloudruPrice?: string | null;
    portalIds?: Map<string, number>;
    /** Месячные лимиты Яндекса порталов: домен → рубли. */
    budgets?: Record<string, number>;
    /** Счётчик отправок в Яндекс: день → портал → отправки; Error — Redis недоступен. */
    submissions?: Map<string, YandexSubmissionDay> | Error;
}) {
    const aggregate = jest.fn(
        (
            slice: SpendSlice,
            groupBy: SpendGroupBy,
        ): Promise<SpendAggregateRow[]> => {
            const isPrevious = slice.from.getTime() < Date.UTC(2026, 9, 31, 21);
            if (isPrevious) return Promise.resolve(options.previous ?? []);
            return Promise.resolve(options.byGroup?.[groupBy] ?? []);
        },
    );
    const repository = {
        aggregate,
        longestYandexCalls: jest.fn().mockResolvedValue(options.calls ?? []),
        portalIds: jest
            .fn()
            .mockResolvedValue(options.portalIds ?? new Map<string, number>()),
    } as unknown as TranscriptionSpendRepository;
    const price = options.price === undefined ? null : options.price;
    const settings: VendorSettingsReader = {
        get: (key: string) => {
            if (key === 'CLOUDRU_WHISPER_KOPECKS_PER_MINUTE') {
                return Promise.resolve(options.cloudruPrice ?? null);
            }
            return price instanceof Error
                ? Promise.reject(price)
                : Promise.resolve(price);
        },
        getMany: () => Promise.resolve({}),
    };
    const budgets = options.budgets ?? {};
    const portalAiSettings = {
        findEnabled: jest.fn().mockResolvedValue(
            Object.entries(budgets).map(([domain, yandexMonthlyBudgetRub]) => ({
                domain,
                yandexMonthlyBudgetRub,
            })),
        ),
        getByDomain: jest.fn((domain: string) =>
            Promise.resolve(
                domain in budgets
                    ? { yandexMonthlyBudgetRub: budgets[domain] }
                    : null,
            ),
        ),
    };
    const submissions =
        options.submissions ?? new Map<string, YandexSubmissionDay>();
    const submissionStats = {
        byDays: jest.fn((days: readonly string[]) =>
            submissions instanceof Error
                ? Promise.reject(submissions)
                : Promise.resolve(
                      new Map(
                          [...submissions].filter(([day]) =>
                              days.includes(day),
                          ),
                      ),
                  ),
        ),
    };
    const service = new TranscriptionSpendService(
        repository,
        new TranscriptionPriceService(
            { get: () => undefined } as never,
            settings,
        ),
        portalAiSettings as never,
        submissionStats as never,
    );
    return {
        service,
        aggregate,
        repository,
        portalAiSettings,
        submissionStats,
    };
}
