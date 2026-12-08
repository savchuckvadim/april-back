import {
    CLOUD_WHISPER_PROVIDERS,
    type CloudWhisperProvider,
} from '@lib/ai-presets';
export * from './transcription-spend-month.util';
export * from './transcription-spend-alert.util';

/**
 * Расход на распознавание звонков — чистые правила без DI и Prisma
 * (13.11.2026: «какой портал сколько денег съел»).
 *
 * Платит April Яндексу и, с 08.12.2026, Cloud.ru (облачный Whisper в
 * запасе за Groq). VibeCode, Groq и свой Whisper в расходе — нули.
 * Яндекс считает посекундно, пару каналов — как один, а звонок короче
 * 15 секунд — как 15 секунд; Cloud.ru — по фактическим секундам, без
 * минимума. Длительность берётся из строки транскрибации (телефония), не из
 * файла записи: расхождение со счётом — секунды на звонок. Не видны и
 * попытки, когда распознаватель сорвался и звонок распознал запасной: за
 * них, вероятно, тоже взяли деньги.
 */

/** Распознаватели в сводке расхода, в порядке показа. */
export const TRANSCRIPTION_SPEND_PROVIDERS = [
    'yandex',
    'vibecode',
    'whisper-groq',
    'whisper-cloudru',
    'whisper',
    'other',
] as const;
export type TranscriptionSpendProvider =
    (typeof TRANSCRIPTION_SPEND_PROVIDERS)[number];

/** Как распознаватель называется в админке. */
export const TRANSCRIPTION_SPEND_PROVIDER_LABELS: Readonly<
    Record<TranscriptionSpendProvider, string>
> = {
    yandex: 'Яндекс',
    vibecode: 'VibeCode',
    'whisper-groq': 'Whisper · Groq',
    'whisper-cloudru': 'Whisper · Cloud.ru',
    whisper: 'Свой Whisper',
    other: 'Другой',
};

/** Облако Whisper → строка расхода. */
const WHISPER_CLOUD_SPEND: Readonly<
    Record<CloudWhisperProvider, TranscriptionSpendProvider>
> = {
    groq: 'whisper-groq',
    cloudru: 'whisper-cloudru',
};

/** Цены распознавания, копеек за минуту записи (из «Настроек приложения»). */
export interface TranscriptionSpendPrices {
    yandex: number;
    cloudru: number;
}

/**
 * Тариф платного распознавателя: по какой цене и с минимумом ли
 * (Яндекс — звонок короче 15 с как 15 с, Cloud.ru — по факту).
 */
interface SpendTariff {
    price: keyof TranscriptionSpendPrices;
    minimumBilled: boolean;
}

const SPEND_TARIFFS: Readonly<
    Partial<Record<TranscriptionSpendProvider, SpendTariff>>
> = {
    yandex: { price: 'yandex', minimumBilled: true },
    'whisper-cloudru': { price: 'cloudru', minimumBilled: false },
};

/** Платные — Яндекс и Cloud.ru. */
export const isPaidSpendProvider = (
    provider: TranscriptionSpendProvider,
): boolean => SPEND_TARIFFS[provider] !== undefined;

/** Звонок короче этого Яндекс тарифицирует как 15 секунд. */
export const YANDEX_MIN_BILLED_SEC = 15;

/**
 * Распознаватель по значению колонки `transcriptions.provider`: роутер
 * пишет `yandex`, `bitrix-vibecode`, `local-whisper`, с 08.12.2026 у
 * облачного Whisper — с облаком (`local-whisper:groq`,
 * `local-whisper:cloudru`); старые строки могли писать иначе — сравнение
 * без регистра и по вхождению. Whisper без облака (старые строки, свой
 * сервер, длинные звонки кусками) — «Свой Whisper».
 */
export function spendProviderOf(
    raw: string | null | undefined,
): TranscriptionSpendProvider {
    const value = (raw ?? '').trim().toLowerCase();
    if (value.startsWith('yandex')) return 'yandex';
    if (value.includes('vibecode')) return 'vibecode';
    if (!value.includes('whisper')) return 'other';
    const cloud = CLOUD_WHISPER_PROVIDERS.find(item => value.includes(item));
    return cloud ? WHISPER_CLOUD_SPEND[cloud] : 'whisper';
}

/** Рубли за оплачиваемые секунды по цене минуты в копейках; до копеек. */
export function spendRub(billedSec: number, kopecksPerMinute: number): number {
    return Math.round((billedSec / 60) * kopecksPerMinute) / 100;
}

/** Минуты с одним знаком после запятой. */
export const spendMinutes = (sec: number): number => Math.round(sec / 6) / 10;

/**
 * Число из ответа сырого SQL: COUNT в MySQL приходит bigint, SUM — Decimal
 * (объект с toString), NULL — null.
 */
export function spendNumber(value: unknown): number {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'bigint') return Number(value);
    const text =
        typeof value === 'string'
            ? value
            : typeof value === 'object'
              ? (value as { toString(): string }).toString()
              : '';
    const parsed = Number(text);
    return text !== '' && Number.isFinite(parsed) ? parsed : 0;
}

/** Строка агрегата: один распознаватель (как записан в базе) в срезе. */
export interface SpendAggregate {
    provider: string | null;
    calls: number;
    /** Сумма известных длительностей, секунд. */
    knownSec: number;
    /** Та же сумма, но звонок короче 15 с — как 15 с. */
    billedSec: number;
    /** Звонков без длительности: в минуты и рубли не попали. */
    unknownCalls: number;
}

/** Итог по одному распознавателю. */
export interface SpendByProvider {
    provider: TranscriptionSpendProvider;
    label: string;
    paid: boolean;
    calls: number;
    minutes: number;
    billedMinutes: number;
    rub: number;
    unknownDurationCalls: number;
}

/** Итог среза: все распознаватели, отдельно Яндекс и Cloud.ru. */
export interface SpendTotals {
    calls: number;
    minutes: number;
    /** Рубли Яндекса (по ним и месячный лимит); Cloud.ru — в cloudruRub. */
    rub: number;
    /** Рубли облачного Whisper Cloud.ru. */
    cloudruRub: number;
    yandexCalls: number;
    yandexMinutes: number;
    unknownDurationCalls: number;
    /**
     * Отправок в Яндекс по счётчику стража (Redis), включая повторы одного
     * звонка; null — счётчика за срез нет (yandex-submission-stats.util).
     */
    yandexSubmissions: number | null;
    /** Минут записей во всех отправках в Яндекс; null — счётчика нет. */
    yandexSubmittedMinutes: number | null;
}

type ProviderSums = Omit<SpendAggregate, 'provider'>;

/** Оплачиваемые минуты и рубли распознавателя по его тарифу; бесплатный — нули. */
function providerCost(
    provider: TranscriptionSpendProvider,
    sum: ProviderSums,
    prices: TranscriptionSpendPrices,
): Pick<SpendByProvider, 'billedMinutes' | 'rub'> {
    const tariff = SPEND_TARIFFS[provider];
    if (!tariff) return { billedMinutes: 0, rub: 0 };
    const sec = tariff.minimumBilled ? sum.billedSec : sum.knownSec;
    return {
        billedMinutes: spendMinutes(sec),
        rub: spendRub(sec, prices[tariff.price]),
    };
}

/**
 * Сводит строки агрегата по распознавателям в порядке
 * {@link TRANSCRIPTION_SPEND_PROVIDERS}; распознаватели без звонков не
 * показываются.
 */
export function spendByProvider(
    rows: readonly SpendAggregate[],
    prices: TranscriptionSpendPrices,
): SpendByProvider[] {
    const sums = new Map<TranscriptionSpendProvider, ProviderSums>();
    for (const row of rows) {
        const key = spendProviderOf(row.provider);
        const sum = sums.get(key) ?? {
            calls: 0,
            knownSec: 0,
            billedSec: 0,
            unknownCalls: 0,
        };
        sum.calls += row.calls;
        sum.knownSec += row.knownSec;
        sum.billedSec += row.billedSec;
        sum.unknownCalls += row.unknownCalls;
        sums.set(key, sum);
    }
    return TRANSCRIPTION_SPEND_PROVIDERS.flatMap(provider => {
        const sum = sums.get(provider);
        if (!sum || sum.calls === 0) return [];
        return [
            {
                provider,
                label: TRANSCRIPTION_SPEND_PROVIDER_LABELS[provider],
                paid: isPaidSpendProvider(provider),
                calls: sum.calls,
                minutes: spendMinutes(sum.knownSec),
                ...providerCost(provider, sum, prices),
                unknownDurationCalls: sum.unknownCalls,
            },
        ];
    });
}

/**
 * Итог среза по уже сведённым распознавателям. Отправки в Яндекс — из
 * другого источника (счётчик в Redis): здесь null, накладывает сервис.
 */
export function spendTotals(
    providers: readonly SpendByProvider[],
): SpendTotals {
    const yandex = providers.find(item => item.provider === 'yandex');
    const cloudru = providers.find(item => item.provider === 'whisper-cloudru');
    const sum = (pick: (item: SpendByProvider) => number): number =>
        providers.reduce((total, item) => total + pick(item), 0);
    return {
        calls: sum(item => item.calls),
        minutes: Math.round(sum(item => item.minutes) * 10) / 10,
        rub: yandex?.rub ?? 0,
        cloudruRub: cloudru?.rub ?? 0,
        yandexCalls: yandex?.calls ?? 0,
        yandexMinutes: yandex?.minutes ?? 0,
        unknownDurationCalls: sum(item => item.unknownDurationCalls),
        yandexSubmissions: null,
        yandexSubmittedMinutes: null,
    };
}

/**
 * Группирует строки агрегата по ключу (портал, день, сотрудник) и сводит
 * каждую группу. Порядок групп — как встретились.
 */
export function spendGroups<T extends SpendAggregate>(
    rows: readonly T[],
    keyOf: (row: T) => string,
    prices: TranscriptionSpendPrices,
): Map<string, { providers: SpendByProvider[]; totals: SpendTotals }> {
    const grouped = new Map<string, T[]>();
    for (const row of rows) {
        const key = keyOf(row);
        grouped.set(key, [...(grouped.get(key) ?? []), row]);
    }
    const result = new Map<
        string,
        { providers: SpendByProvider[]; totals: SpendTotals }
    >();
    for (const [key, group] of grouped) {
        const providers = spendByProvider(group, prices);
        result.set(key, { providers, totals: spendTotals(providers) });
    }
    return result;
}
