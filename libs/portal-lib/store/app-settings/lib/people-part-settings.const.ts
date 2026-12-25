/**
 * Коды настроек «принадлежность сотрудника»: кто на портале работает в
 * отделе продаж, в отделе сервиса и в телемаркетинге. В каждой — ID
 * пользователей Битрикса через запятую (разбор — parseUserIds).
 *
 * Отдельно от реестра: коды нужны и схеме, и правилу группы настроек.
 */
export const PEOPLE_PART_SETTING_CODES = {
    op: 'people_part_op_user_ids',
    os: 'people_part_os_user_ids',
    tmc: 'people_part_tmc_user_ids',
} as const;
