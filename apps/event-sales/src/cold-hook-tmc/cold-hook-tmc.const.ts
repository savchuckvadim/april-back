import { QueueNames } from '@/modules/queue/constants/queue-names.enum';

/**
 * Очередь окон обзвона ТМЦ — своя: долгая пачка отдела продаж её не держит.
 * Регистрируется в `ColdHookTmcModule`, а не в общем `QueueModule`.
 */
export const TMC_COLD_QUEUE = 'event-sales-cold-call-tmc';

/** Задание очереди: окно тишины с запусками одного портала. */
export const TMC_COLD_JOB = 'cold-call-tmc-window';

/**
 * Касса портала — ОБЩАЯ с холодным обзвоном отдела продаж. Окно читает связи
 * клиента и только потом пишет: обзвон ОП и обзвон ТМЦ по одному клиенту,
 * идущие вместе, не увидели бы друг друга и завели бы две работы.
 */
export const TMC_COLD_LANE = QueueNames.EVENT_SALES_COLD_CALL_V2;

/** Сколько окон разных порталов обрабатывается одновременно. */
export const TMC_COLD_LANES = 4;

export const TMC_COLD_RESCUE_CRON_NAME = 'cold-call-tmc-rescue';

/**
 * Каждые полчаса, в :09 и :39 — минуты разведены с остальными кронами
 * (`shared/cron/staggered-crons.const.ts`).
 */
export const TMC_COLD_RESCUE_CRON = '0 9,39 * * * *';

/**
 * Отметки запусков лежат в том же реестре, что у обзвона ОП, но под своим
 * именем портала: запуск ТМЦ не должен сойти за повтор запуска ОП.
 */
export const tmcLaunchScope = (domain: string): string => `tmc:${domain}`;
