import { normalizeInvoiceNumber } from '@app/konstructor/modules/konstructor-invoice/lib/normalize-invoice-number';
import { OnecPaymentInput } from '../type/onec-payment.type';

/** Откуда номер-кандидат, от надёжного к слабому: в этом порядке выбираются ссылки платежа. */
export const NUMBER_CANDIDATE_TIER = {
    /** Расшифровка 1С: `invoices[].number`. */
    invoices: 'invoices',
    /** Назначение: за «№», «N», «No», «#», «сч.», «счёт…» или в перечне за ними. */
    marked: 'marked',
    /** Назначение: прочие номероподобные токены (цифры вместе с буквами, дефисом или слэшем). */
    loose: 'loose',
    /** Назначение: номер за словом другого документа («по договору № Г3-15»). */
    foreign: 'foreign',
} as const;

export type NumberCandidateTier =
    (typeof NUMBER_CANDIDATE_TIER)[keyof typeof NUMBER_CANDIDATE_TIER];

/** Номер, который может оказаться номером нашего счёта. */
export interface InvoiceNumberCandidate {
    /** Как написан, без хвостовой пунктуации. */
    readonly number: string;
    readonly tier: NumberCandidateTier;
}

const TIER_RANK: Readonly<Record<NumberCandidateTier, number>> = {
    invoices: 0,
    marked: 1,
    loose: 2,
    foreign: 3,
};

/** Хвостовая пунктуация номера: «№ 112-551.» → «112-551». */
export const trimNumber = (value: string): string =>
    value.trim().replace(/[.,;:)\]»"'!?/-]+$/u, '');

// что вырезается из назначения до поиска прочих номероподобных токенов

/** Тире и минусы → дефис, узкие и неразрывные пробелы → пробел (знак на знак). */
const DASHES = /[\u2010-\u2015\u2212]/g;
const NARROW_SPACES = /[\u00a0\u202f]/g;

const MONTHS = String.raw`(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)\p{L}*`;

/** Дата числами: 01.12.2026, 1.12.26, 01/12/2026 (день и месяц проверяются). */
const DMY_DATE =
    /(?<![\p{L}\p{N}])(\d{1,2})[./](\d{1,2})[./](?:\d{4}|\d{2})(?![\p{N}])/gu;

/** Дата ISO: 2026-12-01. */
const ISO_DATE = /(?<![\p{L}\p{N}])\d{4}-(\d{1,2})-(\d{1,2})(?![\p{N}])/gu;

/** Дата словами и год: «1 декабря 2026 г.», «декабрь 2026», «2026 г.». */
const WORD_DATES = [
    new RegExp(
        String.raw`(?<![\p{N}])\d{1,2}\s+${MONTHS}(?:\s+\d{4}(?![\p{N}]))?`,
        'giu',
    ),
    new RegExp(String.raw`${MONTHS}\s+\d{4}(?![\p{N}])`, 'giu'),
    /(?<![\p{L}\p{N}])\d{4}\s*г(?:\.|од\p{L}*|(?![\p{L}]))/giu,
];

/** Проценты: «20%», «20 %», «18,5%». */
const PERCENT = /(?<![\p{N}.,])\d{1,3}(?:[.,]\d+)?\s*%/gu;

/** Число суммы: «64 814», «64814». */
const AMOUNT = String.raw`(?:\d{1,3}(?: \d{3})+|\d+)`;

/**
 * Сумма с копейками: «64 814,40», «64814.40», «8405,33»; запятая или точка
 * сразу за суммой (конец фразы, перечень) сумму не отменяет.
 */
const DECIMAL_SUM = new RegExp(
    String.raw`(?<![\p{N}.,])${AMOUNT}[.,]\d{1,2}(?![\p{N}]|[.,]\p{N})`,
    'gu',
);

/** Сумма за денежным словом, копейки и через дефис: «НДС 10802-40», «Сумма 50 432-00». */
const MONEY_AFTER_WORD = new RegExp(
    String.raw`(?<=(?:НДС|сумм\p{L}*|итого|стоимост\p{L}*)[^\p{L}\p{N}]{0,12})${AMOUNT}(?:[.,-]\d{2})?(?![\p{N}])`,
    'giu',
);

/** Сумма перед валютой: «50432-00 руб.», «64 814 ₽». */
const MONEY_BEFORE_CURRENCY = new RegExp(
    String.raw`(?<![\p{L}\p{N}])${AMOUNT}(?:[.,-]\d{2})?(?=\s*(?:руб|₽|коп|rub))`,
    'giu',
);

const isDayMonth = (day: string, month: string): boolean =>
    Number(day) >= 1 &&
    Number(day) <= 31 &&
    Number(month) >= 1 &&
    Number(month) <= 12;

/** Вырезанное заменяется пробелами той же длины: позиции не сдвигаются. */
const blank = (value: string): string => ' '.repeat(value.length);

/** Назначение без дат, процентов и сумм: их цифры похожи на номера. */
const maskNoise = (text: string): string => {
    let masked = text
        .replace(DMY_DATE, (date: string, day: string, month: string) =>
            isDayMonth(day, month) ? blank(date) : date,
        )
        .replace(ISO_DATE, (date: string, month: string, day: string) =>
            isDayMonth(day, month) ? blank(date) : date,
        );
    for (const pattern of WORD_DATES) {
        masked = masked.replace(pattern, blank);
    }
    return masked
        .replace(PERCENT, blank)
        .replace(DECIMAL_SUM, blank)
        .replace(MONEY_AFTER_WORD, blank)
        .replace(MONEY_BEFORE_CURRENCY, blank);
};

// признаки номера счёта

/** Буквы и цифры, внутри — дефис или слэш: «Г1-15», «112-6813», «45/2026». */
const TOKEN = /[\p{L}\p{N}]+(?:[-/][\p{L}\p{N}]+)*/gu;

/** Номер за признаком как написан: до пробела, запятой или точки с запятой. */
const RAW_NUMBER = /^[«"']?([\p{L}\p{N}][^\s,;«»"()]*)/u;

/** Продолжение номера за признаком через дефис с пробелами: «Г1 - 15». */
const RAW_SPACED_TAIL = /^(?:\s+-\s*|\s*-\s+)([\p{L}\p{N}][^\s,;«»"()]*)/u;

const HAS_DIGIT = /\d/;
const ONLY_DIGITS = /^\d+$/;
const STARTS_WITH_DIGIT = /^\d/;

/** 9 и больше цифр подряд: ИНН, КПП, БИК, ОГРН, расчётный счёт, телефон. */
const REQUISITE_DIGITS = /\d{9,}/;

/** Номер в журнале не длиннее колонки `number`. */
const MAX_NUMBER_LENGTH = 64;

/** Сколько знаков перед токеном смотреть в поисках признака. */
const CONTEXT_LENGTH = 80;

/** «№», «No», «Nr», «N», «#» перед номером. */
const SIGN = String.raw`(?:№+|#|(?<![\p{L}\p{N}])(?:No|Nr|N[°º]?)\.?)`;

/** «сч.», «сч-ту», «счёт», «счета», «счету», «счетам»… перед номером. */
const INVOICE_WORD = String.raw`(?<![\p{L}])(?:сч[её]т(?:а|у|ом|е|ам|ов|ами|ах)?|сч-т\p{L}{0,2}|сч)(?![\p{L}])\.?`;

const MARKER = String.raw`(?:(?<word>${INVOICE_WORD})|${SIGN})[\s:«"']*(?:${SIGN}[\s:«"']*)?`;

/** Каждый признак в тексте: номер начинается сразу за ним. */
const MARKERS = new RegExp(MARKER, 'giu');

/** Признак в конце текста перед токеном; у «счету №» признак — слово. */
const MARKER_TAIL = new RegExp(`${MARKER}$`, 'iu');

/** Другой документ: договор, акт, накладная, счёт-фактура, платёжное поручение… */
const FOREIGN_WORD = String.raw`(?<![\p{L}])(?:договор|дог|контракт|акт|накладн|заказ|спецификац|фактур|с\/ф|сч\/ф|с-ф|сч-ф|с\.ф|сч\.\s?ф|п\/п|пп|плат[её]жн|поручени|заявк|письм)[\p{L}.]*`;

/**
 * «№» относится к другому документу. Между словом и «№» не больше двух слов
 * («по договору поставки № 45»).
 */
const FOREIGN_BEFORE_SIGN = new RegExp(
    String.raw`${FOREIGN_WORD}(?:\s+[\p{L}.]+){0,2}[\s,]*$`,
    'iu',
);

/** Номер сразу за словом другого документа, без «№»: «по договору 45-2026». */
const FOREIGN_BEFORE_NUMBER = new RegExp(
    String.raw`${FOREIGN_WORD}[\s:]*$`,
    'iu',
);

/** «Счёт-договор», «счёт-оферта» — это счёт. */
const INVOICE_COMPOUND_TAIL =
    /(?<![\p{L}])сч[её]т\p{L}*\s*-\s*(?:договор|оферт)\p{L}*[\s,]*$/iu;

/**
 * Между номерами перечня только запятые, точки с запятой, «и» и «от» (дата
 * за «от» уже вырезана): «112-551 от 01.12.2026, 112-552».
 */
const LIST_GAP = /^(?:[\s,;]|(?<![\p{L}])(?:и|от)(?![\p{L}]))*$/iu;

/** Номер, записанный с пробелами у дефиса: «Г1 - 15». */
const SPACED_DASH_GAP = /^\s*-\s*$/;
const HAS_SPACE = /\s/;

/**
 * Префикс номера без дефиса («Г1», «СЧ7»): перед «- 15» это начало номера
 * «Г1-15», отдельно он не кандидат. У «112-6813 - …» и чисел обе части
 * остаются кандидатами: за дефисом может идти сумма.
 */
const PREFIX_ONLY = /^(?=.*\p{L})[\p{L}\p{N}]+$/u;

type TokenKind = 'marked' | 'loose' | 'foreign';

interface Token {
    readonly text: string;
    readonly start: number;
    readonly end: number;
}

interface PreviousNumber {
    readonly end: number;
    readonly kind: TokenKind;
}

/** Найденный кандидат с местом в назначении: по нему восстанавливается порядок. */
interface Located {
    readonly number: string;
    readonly tier: NumberCandidateTier;
    readonly at: number;
}

/** «№» перед позицией относится к другому документу (договор, акт…). */
const isForeignSign = (masked: string, signAt: number): boolean => {
    const head = masked.slice(Math.max(0, signAt - CONTEXT_LENGTH), signAt);
    return !INVOICE_COMPOUND_TAIL.test(head) && FOREIGN_BEFORE_SIGN.test(head);
};

/** Номер за признаком «№» или «счёт», в перечне за ним или сам по себе. */
const kindAt = (
    masked: string,
    start: number,
    previous: PreviousNumber | null,
): TokenKind => {
    const context = masked.slice(Math.max(0, start - CONTEXT_LENGTH), start);
    const marker = MARKER_TAIL.exec(context);
    if (marker) {
        const signAt = start - context.length + marker.index;
        return !marker.groups?.word && isForeignSign(masked, signAt)
            ? 'foreign'
            : 'marked';
    }
    if (INVOICE_COMPOUND_TAIL.test(context)) {
        return 'marked';
    }
    if (previous && LIST_GAP.test(masked.slice(previous.end, start))) {
        return previous.kind;
    }
    return FOREIGN_BEFORE_NUMBER.test(context) ? 'foreign' : 'loose';
};

/** Годится ли токен в кандидаты: на реквизиты и количество не похож. */
const acceptable = (number: string, kind: TokenKind): boolean =>
    !REQUISITE_DIGITS.test(number) &&
    // одни цифры без признака счёта: скорее количество, год или сумма
    !(kind !== 'marked' && ONLY_DIGITS.test(number));

/**
 * Номер сразу за признаком счёта, как написан: менеджер мог выдать номер
 * руками в любом виде («15/12», «2026-15», «01.12.2026»), поэтому без
 * фильтров формы; решает сверка с журналом. «№» после договора, акта,
 * счёта-фактуры, платёжного поручения даёт уровень `foreign`, и там номер
 * проходит те же фильтры, что в тексте: одни цифры за «договор №», «акт №»,
 * «п/п №» — номер того документа; совпав со счётом журнала, он увёл бы
 * оплату на чужой счёт. «договор № Г3-15» остаётся кандидатом.
 */
const numbersAfterMarkers = (text: string, masked: string): Located[] => {
    const found: Located[] = [];
    // признаки ищутся по исходному тексту: на месте вырезанной даты пробелы,
    // и признак «съел» бы их вместе с номером; позиции у текстов общие
    for (const marker of text.matchAll(MARKERS)) {
        const tier: NumberCandidateTier =
            !marker.groups?.word && isForeignSign(masked, marker.index)
                ? NUMBER_CANDIDATE_TIER.foreign
                : NUMBER_CANDIDATE_TIER.marked;
        const at = marker.index + marker[0].length;
        const raw = RAW_NUMBER.exec(text.slice(at));
        if (!raw) {
            continue;
        }
        const number = trimNumber(raw[1]);
        const spaced = RAW_SPACED_TAIL.exec(text.slice(at + raw[0].length));
        const keep = (value: string): boolean =>
            tier !== NUMBER_CANDIDATE_TIER.foreign ||
            acceptable(value, 'foreign');
        if ((!spaced || !PREFIX_ONLY.test(number)) && keep(number)) {
            found.push({ number, tier, at });
        }
        const joined = spaced ? `${number}-${trimNumber(spaced[1])}` : null;
        if (joined && keep(joined)) {
            found.push({ number: joined, tier, at });
        }
    }
    return found;
};

/**
 * Прочие токены: по назначению без дат, процентов и сумм. За признаком и в
 * перечне за ним — `marked`, за словом другого документа — `foreign`,
 * иначе `loose`.
 */
const numbersInText = (masked: string): Located[] => {
    const tokens: Token[] = [...masked.matchAll(TOKEN)].map(match => ({
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
    }));
    const found: Located[] = [];
    const push = (number: string, kind: TokenKind, at: number): void => {
        if (acceptable(number, kind)) {
            found.push({ number, tier: kind, at });
        }
    };

    let previous: PreviousNumber | null = null;
    tokens.forEach((token, index) => {
        const next = tokens[index + 1];
        const gap = next ? masked.slice(token.end, next.start) : '';
        const joined =
            !!next &&
            STARTS_WITH_DIGIT.test(next.text) &&
            SPACED_DASH_GAP.test(gap) &&
            HAS_SPACE.test(gap);
        if (joined) {
            push(
                `${token.text}-${next.text}`,
                kindAt(masked, token.start, previous),
                token.start,
            );
        }
        if (!HAS_DIGIT.test(token.text)) {
            return;
        }
        const kind = kindAt(masked, token.start, previous);
        if (!joined || !PREFIX_ONLY.test(token.text)) {
            push(token.text, kind, token.start);
        }
        // реквизиты обрывают перечень номеров
        previous = REQUISITE_DIGITS.test(token.text)
            ? null
            : { end: token.end, kind };
    });
    return found;
};

/**
 * Номера-кандидаты из назначения платежа, в порядке появления, без повторов
 * (повтор с признаком сильнее повтора без него).
 *
 * - Сразу за «№», «N», «No», «#», «сч.», «счёт…» — номер как написан, без
 *   фильтров формы: даже похожий на дату, сумму или ИНН (ручной номер
 *   менеджера). «Г1 - 15» склеивается в «Г1-15».
 * - Остальное ищется по тексту без дат (01.12.2026, 2026-12-01, «1 декабря
 *   2026 г.»), процентов («НДС 20%») и сумм («64 814,40», «НДС 10802-40»,
 *   «50432-00 руб.»): токены из букв и цифр с дефисами и слэшами. В перечне
 *   за признаком (через запятую, «и», «от <дата>») — `marked`, иначе `loose`,
 *   если кроме цифр в токене есть буква, дефис или слэш; 9 и больше цифр
 *   подряд (ИНН, КПП, БИК, расчётный счёт) — не номер.
 * - Номер за «№» после договора, акта, счёта-фактуры, платёжного поручения
 *   и других документов или прямо за словом такого документа — последний
 *   уровень `foreign`: он тоже сверяется с журналом, но только если выше
 *   ничего не нашлось («счёт-договор» — это счёт). Одни цифры такого уровня
 *   не кандидаты: «договор № 15», «п/п № 245» — номера тех документов.
 */
export const extractPurposeNumbers = (
    purpose: string | null | undefined,
): InvoiceNumberCandidate[] => {
    const text = (purpose ?? '')
        .replace(DASHES, '-')
        .replace(NARROW_SPACES, ' ');
    const masked = maskNoise(text);
    const located = [
        ...numbersAfterMarkers(text, masked),
        ...numbersInText(masked),
    ]
        .filter(
            candidate =>
                HAS_DIGIT.test(candidate.number) &&
                candidate.number.length <= MAX_NUMBER_LENGTH,
        )
        .sort((left, right) => left.at - right.at);

    const result: InvoiceNumberCandidate[] = [];
    const indexOf = new Map<string, number>();
    for (const candidate of located) {
        const key = normalizeInvoiceNumber(candidate.number);
        const index = indexOf.get(key);
        if (index === undefined) {
            indexOf.set(key, result.length);
            result.push({ number: candidate.number, tier: candidate.tier });
        } else if (TIER_RANK[candidate.tier] < TIER_RANK[result[index].tier]) {
            result[index] = { number: candidate.number, tier: candidate.tier };
        }
    }
    return result;
};

/**
 * Номера-кандидаты оплаты 1С: расшифровка (`invoices[].number`), затем
 * назначение платежа (`extractPurposeNumbers`). Повторы (с точностью до
 * `normalizeInvoiceNumber`) сливаются в самый надёжный источник; порядок —
 * от надёжного к слабому, внутри источника — как в оплате. Нашими кандидаты
 * становятся только после сверки с журналом.
 */
export const extractInvoiceNumberCandidates = (
    input: Pick<OnecPaymentInput, 'invoices' | 'purpose'>,
): InvoiceNumberCandidate[] => {
    const all: InvoiceNumberCandidate[] = [
        ...(input.invoices ?? [])
            .map(invoice => trimNumber(invoice.number ?? ''))
            .filter(number => HAS_DIGIT.test(number))
            .map(number => ({ number, tier: NUMBER_CANDIDATE_TIER.invoices })),
        ...extractPurposeNumbers(input.purpose),
    ];
    const best = new Map<string, InvoiceNumberCandidate>();
    for (const candidate of all) {
        const key = normalizeInvoiceNumber(candidate.number);
        const current = best.get(key);
        if (!current || TIER_RANK[candidate.tier] < TIER_RANK[current.tier]) {
            best.set(key, candidate);
        }
    }
    return [...best.values()].sort(
        (left, right) => TIER_RANK[left.tier] - TIER_RANK[right.tier],
    );
};
