import { PageDefaults } from '@lib/shared';

/** Страница списков для 1С: по сто записей, не больше пятисот. */
export const ONEC_LIST_PAGE: PageDefaults = {
    pageSize: 100,
    maxPageSize: 500,
};
