import { IBXDeal } from '@/modules/bitrix';

/** Поле анкеты презентации в обновлении сделки: ключ UF и название. */
export interface BaseDealSurveyField {
    key: string;
    title: string;
}

/**
 * Обновление существующей «ОП Основная», собранное отчётом.
 *
 * Уходит НЕ в основной пачке, а отдельной после неё (см.
 * BaseDealUpdateWriter): строка сделки может не вместить очередное длинное
 * текстовое поле, и ошибка базы в пачке откатила бы задачу, «ОП KPI» и
 * «ОП История» того же отчёта.
 *
 * Значения полей уже подготовлены для batch-провода (toBatchSafeText).
 */
export interface BaseDealUpdate {
    dealId: number;
    fields: Partial<IBXDeal>;
    /** Поля анкеты из `fields` — при нехватке места ужимаются первыми. */
    survey: readonly BaseDealSurveyField[];
}
