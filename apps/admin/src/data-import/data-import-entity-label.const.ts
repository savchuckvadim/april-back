import type { ImportFieldEntity } from '@lib/data-import';

/**
 * Сущность цели в родительном падеже («поле …») для ошибок и журнала: у
 * компании и контакта колонки называются одинаково («Сумма»), без сущности
 * человек не поймёт, о каком поле речь.
 */
export const DATA_IMPORT_ENTITY_GENITIVE: Readonly<
    Record<ImportFieldEntity, string>
> = {
    company: 'компании',
    contact: 'контакта',
};
