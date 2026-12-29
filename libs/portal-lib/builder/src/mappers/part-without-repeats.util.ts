import { FieldModel } from './pbx-field.mapper';

/** Поле без второго списка вариантов: `bitrixfielditems` повторял `items`. */
export type PartField = Omit<FieldModel, 'bitrixfielditems'>;

interface EntityWithFields {
    bitrixfields: FieldModel[];
    /** Второй список полей: у смартов это повтор, в части его нет ни у кого. */
    fields?: unknown;
}

/** Сущность для ручки частей: каждое поле и каждый вариант — один раз. */
export type PartEntity<T extends EntityWithFields> = Omit<
    T,
    'bitrixfields' | 'fields'
> & { bitrixfields: PartField[] };

const fieldWithoutRepeats = (field: FieldModel): PartField => {
    const part: PartField & { bitrixfielditems?: unknown } = { ...field };
    delete part.bitrixfielditems;
    return part;
};

/**
 * Убрать повторы, которые полная модель унаследовала от Laravel: у поля
 * варианты лежат и в `items`, и в `bitrixfielditems`, у смарта поля — и в
 * `bitrixfields`, и в `fields`. Это до сорока процентов ответа, а фронты
 * читают только `items` и `bitrixfields` (сверено 29.12.2026).
 */
export const withoutRepeats = <T extends EntityWithFields>(
    entity: T,
): PartEntity<T> => {
    const part: Omit<T, 'bitrixfields' | 'fields'> & {
        bitrixfields: PartField[];
        fields?: unknown;
    } = {
        ...entity,
        bitrixfields: entity.bitrixfields.map(fieldWithoutRepeats),
    };
    delete part.fields;
    return part;
};
