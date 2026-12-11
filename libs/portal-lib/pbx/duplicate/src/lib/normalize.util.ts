/**
 * Нормализация сигналов. Без неё поиск дублей не работает: один и тот же
 * телефон записан как `+7 (999) 123-45-67`, `89991234567` и `9991234567`,
 * а ИНН может быть вписан в название компании вперемешку с текстом.
 */
import { createHash } from 'crypto';

/**
 * Организационно-правовые формы, которые не несут смысла при сравнении
 * названий. Убираем их не регэкспом с `\b` (в JS граница слова считается по
 * ASCII и на кириллице не срабатывает), а отбрасыванием целых токенов.
 */
const LEGAL_FORMS = new Set([
    'ооо',
    'оао',
    'зао',
    'пао',
    'нао',
    'ао',
    'ип',
    'пбоюл',
    'гуп',
    'муп',
    'фгуп',
    'нко',
    'ано',
    'тсж',
    'снт',
    'ltd',
    'llc',
    'inc',
    'gmbh',
]);

/**
 * Телефон → последние 10 цифр.
 *
 * Именно 10: так `+79991234567`, `89991234567` и `9991234567` схлопываются в
 * один ключ — это НАШ ключ сравнения. В findbycomm его в таком виде не
 * слать: Битрикс по 10 цифрам не находит «8…»/«+7…» — см. phoneSearchVariants.
 * Короче 10 цифр (внутренние номера) — не сигнал, вернём null.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = String(raw).replace(/\D/g, '');
    if (digits.length < 10) return null;
    return digits.slice(-10);
}

/**
 * Значения для crm.duplicate.findbycomm по ключу из 10 цифр.
 *
 * Проверено на garant 11.12.2026: Битрикс хранит «8…» и «+7…» как «7…» и
 * НЕ находит их по 10 цифрам; номер, записанный в CRM 10 цифрами без кода,
 * наоборот, находится только по 10 цифрам. Поэтому ищем обоими вариантами.
 */
export function phoneSearchVariants(key: string): string[] {
    return [`7${key}`, key];
}

/** Email → trim + lowercase; мусор без `@` отбрасываем. */
export function normalizeEmail(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const value = String(raw).trim().toLowerCase();
    if (!value || !value.includes('@') || value.length < 5) return null;
    return value;
}

/**
 * Бесплатные почтовые провайдеры: их домен НЕ идентифицирует организацию —
 * на `@mail.ru` сидит полстраны, и «поиск клиента по домену почты» через
 * такой домен склеил бы посторонних людей. Только для доменных сигналов;
 * точное совпадение целого адреса работает и с бесплатной почтой.
 */
export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
    'mail.ru',
    'bk.ru',
    'inbox.ru',
    'list.ru',
    'internet.ru',
    'yandex.ru',
    'ya.ru',
    'yandex.com',
    'gmail.com',
    'googlemail.com',
    'rambler.ru',
    'lenta.ru',
    'autorambler.ru',
    'icloud.com',
    'me.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'yahoo.com',
    'aol.com',
    'protonmail.com',
    'proton.me',
    'tut.by',
    'ukr.net',
    // Дополнено 09.11.2026: vk.com склеил трёх разных людей из Воронежа,
    // Белгорода и Питера (garant, сделка 102167), xmail.ru — ещё одну пару.
    'vk.com',
    'xmail.ru',
    'mail.ua',
    'narod.ru',
    'myrambler.ru',
    'ro.ru',
    'rambler.ua',
    'pochta.ru',
    'qip.ru',
    'nm.ru',
    'e1.ru',
    'ngs.ru',
    'yandex.by',
    'yandex.kz',
    'yandex.ua',
    'live.ru',
    'msn.com',
    'mail.com',
    'gmx.com',
    'gmx.de',
    'zoho.com',
    'tutanota.com',
    'i.ua',
    'meta.ua',
    'bigmir.net',
]);

/**
 * Домены госсектора и образования: один домен на десятки учреждений.
 * `govvrn.ru` — администрация Воронежской области, `volgadmin.ru` —
 * Волгограда: под ними школы, детсады, ДЮСШ и департаменты, каждое —
 * отдельный клиент (garant, 08.10–09.11.2026). Признак — часть имени, а не
 * список: таких доменов в каждом регионе свои. Перестраховка дешёвая —
 * без доменного сигнала заявка просто не присоединится и попадёт в отчёт
 * по дублям, а ложная склейка уводит клиента чужому менеджеру.
 */
const PUBLIC_SECTOR_LABEL = /(^|[.-])(gov|edu)|gov|admin/;

export function isPublicSectorDomain(domain: string): boolean {
    const labels = domain.toLowerCase().split('.');
    // Последняя метка — зона (ru, com): по ней не судим.
    return labels.slice(0, -1).some(label => PUBLIC_SECTOR_LABEL.test(label));
}

/**
 * Служебные домены: адрес на них клиенту не принадлежит. `garant.ru` —
 * домен самого Гаранта: на нём генератор заявок выдумывает адреса для
 * обращений из мессенджеров (`79601159292.max.fict@garant.ru`). Домен у
 * них у всех один, и «поиск клиента по домену» склеивал разных людей в
 * одного (garant, 06.10.2026: в сделку 92123 ушли девять чужих заявок).
 */
export const SERVICE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
    'garant.ru',
]);

/**
 * Выдуманный адрес заявки: генератор ставит его, когда почты нет, —
 * `<телефон>.<канал>.fict@…`. Человека он не описывает ничем, кроме
 * телефона, а домен у таких адресов общий на всех.
 */
export function isPlaceholderEmail(raw: string | null | undefined): boolean {
    const email = normalizeEmail(raw);
    if (!email) return false;
    const local = email.slice(0, email.lastIndexOf('@'));
    return /(^|\.)fict$/.test(local);
}

/** Домен или его поддомен есть в списке (`vrn.garant.ru` попадает под `garant.ru`). */
const isListedDomain = (
    domain: string,
    list: ReadonlySet<string> | undefined,
): boolean => {
    if (!list?.size) return false;
    if (list.has(domain)) return true;
    for (const listed of list) {
        if (domain.endsWith(`.${listed}`)) return true;
    }
    return false;
};

/**
 * Список доменов из настройки портала: через запятую, точку с запятой или
 * пробел; `@` в начале и регистр не важны. Мусор без точки отбрасывается.
 */
export function parseEmailDomainList(
    raw: string | null | undefined,
): Set<string> {
    return new Set(
        String(raw ?? '')
            .split(/[\s,;]+/)
            .map(item => item.trim().toLowerCase().replace(/^@+/, ''))
            .filter(item => item.includes('.') && !item.includes('@')),
    );
}

/** Домен адреса в нижнем регистре; мусор без `@` → null. */
export function emailDomain(raw: string | null | undefined): string | null {
    const email = normalizeEmail(raw);
    if (!email) return null;
    const domain = email.slice(email.lastIndexOf('@') + 1);
    return domain.includes('.') ? domain : null;
}

/**
 * Корпоративный домен адреса: идентифицирует организацию. Не идентифицируют
 * (→ null): бесплатные провайдеры (FREE_EMAIL_DOMAINS), служебные домены
 * (SERVICE_EMAIL_DOMAINS), выдуманные адреса заявок и домены из списка
 * портала `excluded` (общие домены холдингов, госструктур, свой домен).
 */
export function corporateEmailDomain(
    raw: string | null | undefined,
    excluded?: ReadonlySet<string>,
): string | null {
    if (isPlaceholderEmail(raw)) return null;
    const domain = emailDomain(raw);
    if (!domain || FREE_EMAIL_DOMAINS.has(domain)) return null;
    if (isPublicSectorDomain(domain)) return null;
    if (isListedDomain(domain, SERVICE_EMAIL_DOMAINS)) return null;
    if (isListedDomain(domain, excluded)) return null;
    return domain;
}

/**
 * Название → lowercase без кавычек, ОПФ и лишних пробелов.
 * `ООО "Ромашка-Плюс"` и `Ромашка Плюс` дают одну строку.
 */
export function normalizeTitle(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const value = String(raw)
        .toLowerCase()
        .replace(/[^a-zа-яё0-9]+/gi, ' ')
        .trim()
        .split(/\s+/)
        .filter(token => token && !LEGAL_FORMS.has(token))
        .join(' ');
    // Огрызки после чистки ОПФ («ООО», «ИП "А"») — не сигнал.
    return value.length >= 3 ? value : null;
}

/**
 * ИНН → строка цифр, если она валидна по контрольной сумме.
 *
 * Проверка суммы обязательна: ИНН мы вытаскиваем в том числе из свободного
 * текста (названия, комментарии таймлайна), и без неё любой десятизначный
 * номер телефона превратился бы в «ИНН» и дал ложные дубли.
 */
export function normalizeInn(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = String(raw).replace(/\D/g, '');
    return isValidInn(digits) ? digits : null;
}

/**
 * Все валидные ИНН из значения поля.
 *
 * Легаси-поля хранят СПИСКИ — «7707083893, 500100732259», через слэш,
 * с префиксами «ИНН». Одиночный normalizeInn склеивал все цифры в одну
 * строку и молча терял оба значения. Сначала пробуем как одиночный
 * (обычный случай, дешевле), затем — извлечение всех валидных из текста.
 */
export function normalizeInnList(raw: string | null | undefined): string[] {
    if (!raw) return [];
    const single = normalizeInn(raw);
    if (single) return [single];
    return extractInnFromText(String(raw));
}

/** Контрольная сумма ИНН: 10 знаков — юрлицо, 12 — физлицо/ИП. */
export function isValidInn(digits: string): boolean {
    if (!/^\d+$/.test(digits)) return false;
    if (digits.length === 10) {
        return checksum(digits, [2, 4, 10, 3, 5, 9, 4, 6, 8]) === +digits[9];
    }
    if (digits.length === 12) {
        const n11 = checksum(digits, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]);
        const n12 = checksum(digits, [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]);
        return n11 === +digits[10] && n12 === +digits[11];
    }
    return false;
}

function checksum(digits: string, weights: number[]): number {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
        sum += weights[i] * +digits[i];
    }
    return (sum % 11) % 10;
}

/**
 * Все валидные ИНН, встречающиеся в свободном тексте.
 * Используется для названий («ООО Ромашка ИНН 7707083893») и таймлайна.
 */
export function extractInnFromText(text: string | null | undefined): string[] {
    if (!text) return [];
    const found = new Set<string>();
    for (const match of String(text).matchAll(/\d{10,12}/g)) {
        const chunk = match[0];
        // 11 цифр — не ИНН, но внутри может лежать валидный 10- или 12-значный.
        for (const candidate of [chunk, chunk.slice(0, 10), chunk.slice(-10)]) {
            if (isValidInn(candidate)) found.add(candidate);
        }
    }
    return [...found];
}

/**
 * ИНН из названия сущности.
 *
 * Отличается от `extractInnFromText` одним правилом: числа в скобках
 * игнорируются. В лидах с сайта номер заявки пишут именно так —
 * «Заявка с сайта (123123213)», и он не имеет к ИНН отношения. Контрольной
 * суммы тут мало: десятизначный номер заявки проходит её примерно в одном
 * случае из одиннадцати, а цена ошибки — ложный дубль у менеджера.
 */
export function extractInnFromTitle(
    title: string | null | undefined,
): string[] {
    if (!title) return [];
    return extractInnFromText(String(title).replace(/\([^)]*\)/g, ' '));
}

/**
 * Все телефоны, встречающиеся в свободном тексте (для скана таймлайна).
 *
 * В свободном тексте рядом лежат даты и суммы, поэтому мало вытащить 10 цифр:
 * `2026-08-03 10:00` тоже даст десять. Берём только то, что выглядит как
 * реальный номер — с явным `+`, либо 11 цифр с 7/8 в начале, либо российский
 * мобильный (10 цифр, начинается с 9).
 */
export function extractPhonesFromText(
    text: string | null | undefined,
): string[] {
    if (!text) return [];
    const found = new Set<string>();
    const re = /\+?\d[\d\s\-()]{8,}\d/g;
    for (const match of String(text).matchAll(re)) {
        const chunk = match[0];
        const digits = chunk.replace(/\D/g, '');
        const looksLikePhone =
            chunk.includes('+') ||
            (digits.length === 11 && /^[78]/.test(digits)) ||
            (digits.length === 10 && digits.startsWith('9'));
        if (!looksLikePhone) continue;

        const phone = normalizePhone(chunk);
        if (phone) found.add(phone);
    }
    return [...found];
}

/** Уникализация с сохранением порядка — сигналы не должны дублироваться. */
export function uniq<T>(items: readonly T[]): T[] {
    return [...new Set(items)];
}

/**
 * Стабильный ключ набора сигналов — им кэшируем результат поиска, чтобы
 * повторный вызов из фрейма в пределах TTL не ходил в Битрикс вообще.
 *
 * Набор сворачивается в sha1: у крупной компании десятки телефонов и почт,
 * а колонка `key` в app_cache — 255 символов (компания 68269 на garant
 * 27.10.2026 падала с «value too long for column key»). Хэш фиксированной
 * длины; порядок значений на него не влияет.
 */
export function signalsCacheKey(signals: {
    phones: string[];
    emails: string[];
    inns: string[];
    titles: string[];
}): string {
    const part = (items: string[]) => [...items].sort().join(',');
    const raw = [
        part(signals.phones),
        part(signals.emails),
        part(signals.inns),
        part(signals.titles),
    ].join('|');
    return createHash('sha1').update(raw).digest('hex');
}

/**
 * Телефоны или почты без повторов ПО СМЫСЛУ: `+7 921 889-28-48`,
 * `89218892848` и `9218892848` — один номер, `Ivan@Mail.ru` и
 * `ivan@mail.ru` — одна почта. Остаётся первое написание (порядок
 * сохраняется); значение, которое не нормализуется, сравнивается как есть.
 * Нужно множественным полям сделки при дописывании повторной заявки.
 */
export function uniqueContacts(
    values: readonly string[],
    kind: 'phone' | 'email',
): string[] {
    const keyOf = kind === 'phone' ? normalizePhone : normalizeEmail;
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of values) {
        const value = String(raw ?? '').trim();
        if (!value) continue;
        const key = keyOf(value) ?? value.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(value);
    }
    return result;
}
