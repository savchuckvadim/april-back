import { capitalizeWord, cleanText } from '../shared/text.util';

/** ФИО человека для Битрикса: LAST_NAME / NAME / SECOND_NAME. */
export interface PersonName {
    lastName: string | null;
    name: string;
    secondName: string | null;
}

/** Разбор ФИО: что получилось и не похож ли порядок на «Имя Отчество Фамилия». */
export interface PersonNameResult {
    person: PersonName;
    /** Второе слово похоже на отчество — порядок, вероятно, «Имя Отчество Фамилия». */
    suspiciousOrder: boolean;
}

const PATRONYMIC = /(вич|вна|ична|инична|кызы|оглы|улы)$/i;
const IP_PREFIX = /^(ип|индивидуальный предприниматель)\.?\s+/i;

/**
 * ФИО как в файле, без угадывания порядка: 3 слова → Фамилия Имя Отчество,
 * 2 → Фамилия Имя, 1 → Имя, больше трёх — целиком в Имя (оно обязательное).
 * Регистр приводится к обычному («ТАСКИНА» → «Таскина»).
 */
export function parsePersonName(
    raw: string | null | undefined,
): PersonNameResult | null {
    const text = cleanText(raw);
    if (!text) return null;
    const words = text.split(' ').map(capitalizeWord);

    if (words.length === 3) {
        const [lastName, name, secondName] = words;
        return {
            person: { lastName, name, secondName },
            suspiciousOrder:
                PATRONYMIC.test(words[1]) && !PATRONYMIC.test(words[2]),
        };
    }
    if (words.length === 2) {
        return {
            person: { lastName: words[0], name: words[1], secondName: null },
            suspiciousOrder: false,
        };
    }
    return {
        person: { lastName: null, name: words.join(' '), secondName: null },
        suspiciousOrder: false,
    };
}

/**
 * ФИО ИП из названия: «ИП ТАСКИНА ЕЛЕНА АЛЕКСАНДРОВНА» → Таскина / Елена /
 * Александровна. Без приставки «ИП» берём название как есть («Нина
 * Николаевна Бреусова» с 12-значным ИНН). Не три слова — целиком в Имя.
 */
export function parseIpName(
    title: string | null | undefined,
): PersonNameResult | null {
    const text = cleanText(title).replace(IP_PREFIX, '');
    const result = parsePersonName(text.replace(/["«»]/g, ''));
    if (!result) return null;
    if (result.person.lastName && !result.person.secondName) {
        // Два слова у ИП — скорее обрезанное ФИО, но не угадываем: целиком.
        return {
            person: {
                lastName: null,
                name: `${result.person.lastName} ${result.person.name}`,
                secondName: null,
            },
            suspiciousOrder: false,
        };
    }
    return result;
}

/** «Таскина Елена Александровна» — для сообщений и сравнения. */
export function formatPersonName(person: PersonName): string {
    return [person.lastName, person.name, person.secondName]
        .filter(Boolean)
        .join(' ');
}
