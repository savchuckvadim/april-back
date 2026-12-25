/** Значение метки для всего, что не влезло в потолок или не из справочника. */
export const LABEL_OTHER = 'other';

/**
 * Ограничитель значений метки: первые `max` разных значений проходят как
 * есть, остальные — `other`. Каждое значение метки — отдельный временной ряд
 * в памяти Prometheus, и без потолка чужие или случайные значения раздули бы
 * его. Список живёт до перезапуска процесса.
 */
export class BoundedLabel {
    private readonly known = new Set<string>();

    constructor(private readonly max: number) {}

    /** Значение занимает место; мест нет — `other`. */
    admit(value: string): string {
        if (this.known.has(value)) return value;
        if (this.known.size >= this.max) return LABEL_OTHER;
        this.known.add(value);
        return value;
    }

    /** Только уже принятое значение; нового места не занимает. */
    peek(value: string): string {
        return this.known.has(value) ? value : LABEL_OTHER;
    }
}
