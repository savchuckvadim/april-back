/**
 * Публичный API хранилища показателей KPI по дням (этап 1а): модуль
 * сервисов, админ-модуль с ручками (только apps/admin), репозитории,
 * константы, контракт очереди, типы и помощники дней.
 */
export * from './kpi-day-store.module';
export * from './admin/kpi-day-store-admin.module';
export * from './constants/kpi-day-store.const';
export * from './constants/kpi-day-store-jobs.const';
export * from './constants/kpi-day-value.const';
export * from './repositories/kpi-event-fact.repository';
export * from './repositories/kpi-day-sync.repository';
export * from './repositories/kpi-call-fact.repository';
export * from './repositories/kpi-day-value.repository';
export * from './services/kpi-day-store-portal.resolver';
export * from './services/kpi-day-store-status.service';
export * from './services/kpi-day-store-jobs.service';
export * from './types/kpi-event-fact.type';
export * from './types/kpi-call-fact.type';
export * from './types/kpi-day-sync.type';
export * from './types/kpi-day-store-admin.type';
export * from './lib/kpi-day.util';
export * from './lib/kpi-chunk.util';
// Общие с ручками записи в Google-таблицу (@lib/kpi-sheet): форма дня и
// проверка диапазона (400 с текстом).
export { assertDayRange } from './lib/kpi-day-range.util';
export { KPI_DAY_STORE_DAY_PATTERN } from './admin/dto/kpi-day-store-period.dto';
