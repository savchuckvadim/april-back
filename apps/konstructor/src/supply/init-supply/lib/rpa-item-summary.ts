import type { IBxRpaItem } from '@lib/bitrix';

/** Служебные поля заявки, которые отдаются наружу. */
const RPA_SUMMARY_FIELDS = [
    'id',
    'typeId',
    'stageId',
    'previousStageId',
    'name',
    'createdTime',
    'updatedTime',
] as const;

/**
 * Заявка для ответа ручки. Пользовательские поля остаются внутри: в файловых
 * Битрикс отдаёт ссылки с ключом доступа, в ответ браузеру им нельзя.
 */
export const rpaItemSummary = (
    item: IBxRpaItem | null,
): Partial<IBxRpaItem> | null =>
    item &&
    Object.fromEntries(
        RPA_SUMMARY_FIELDS.filter(key => key in item).map(key => [
            key,
            item[key],
        ]),
    );
