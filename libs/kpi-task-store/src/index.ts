/**
 * Публичный API хранилища задач группы обзвона: модуль сервисов,
 * админ-модуль с ручками (только apps/admin), репозитории строк задач и
 * состояния загрузки, настройки портала, контракт очереди, константы,
 * типы и помощники (закрытый статус, «нет таблиц»).
 */
export * from './kpi-task-store.module';
export * from './admin/kpi-task-store-admin.module';
export * from './constants/kpi-task-store.const';
export * from './constants/kpi-task-store-jobs.const';
export * from './repositories/kpi-task-fact.repository';
export * from './repositories/kpi-task-sync.repository';
export * from './services/kpi-task-store-settings.reader';
export * from './services/kpi-task-store-status.service';
export * from './services/kpi-task-store-jobs.service';
export * from './types/kpi-task-fact.type';
export * from './types/kpi-task-sync.type';
export * from './types/kpi-task-store-admin.type';
export * from './lib/kpi-task-status.util';
export * from './lib/kpi-task-store-errors.util';
