import { ServiceContactFieldCode } from '../types/service-contact-field.enum';

/** Вариант поля-списка контакта, как его отдаёт Битрикс. */
export interface ContactFieldOption {
    ID: string | number;
    VALUE: string;
}

/**
 * Во что превращается выбранный вариант. Сравниваем по названию: номера
 * вариантов на каждом портале свои.
 */
const COEFFICIENTS: Readonly<
    Record<ServiceContactFieldCode, Readonly<Record<string, number>>>
> = {
    /** Коммуникаций в месяц. */
    [ServiceContactFieldCode.ork_call_frequency]: {
        'не трогать': 0,
        'в критических': 0,
        полгода: 1 / 6,
        'раз в квартал': 1 / 3,
        'раз в месяц': 1,
        'два раз в месяц': 2,
        'два раза в месяц': 2,
        неделя: 4,
    },
    /** Удовлетворённость потребностей, %. */
    [ServiceContactFieldCode.ork_needs]: {
        неудовлетворены: 0,
        'частично удовлетворены': 33,
        'почти удовлетворены': 66,
        удовлетворены: 99,
    },
};

const normalized = (name: string): string =>
    name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Число для выбранного варианта: номер → название → коэффициент.
 *
 * @returns 0 — поле не заполнено; `null` — вариант с незнакомым названием.
 */
export const contactMetric = (
    code: ServiceContactFieldCode,
    selected: unknown,
    options: readonly ContactFieldOption[],
): number | null => {
    const id = Number(selected);
    if (!id) return 0;
    const option = options.find(({ ID }) => Number(ID) === id);
    if (!option) return null;
    return COEFFICIENTS[code][normalized(option.VALUE)] ?? null;
};

/** Число с двумя знаками: доли месяца иначе уходят в карточку хвостом. */
export const roundMetric = (value: number): number =>
    Math.round(value * 100) / 100;
