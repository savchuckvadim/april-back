/**
 * Префикс названия задачи холодного обзвона: «Холодный обзвон <name>».
 *
 * Один на постановку (`ColdTaskFlowService`) и на распознавание: режим
 * «клиент в работе → поставить работающему» по нему отличает уже
 * запланированный обзвон от презентаций и обратных звонков
 * (`xo_start_busy_duplicate_task = skip_xo`). Тот же текст — в задачах
 * «лид → работа» (`XO_TASK_PREFIX`) и в отчёте «Звонков».
 */
export const XO_TASK_TITLE_PREFIX = 'Холодный обзвон';

/** Открытая задача «Холодный обзвон …» — обзвон по клиенту уже запланирован. */
export const isXoTaskTitle = (title: string | null | undefined): boolean =>
    (title ?? '').trim().startsWith(XO_TASK_TITLE_PREFIX);
