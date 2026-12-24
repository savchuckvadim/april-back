/**
 * Публичный API записи KPI в Google-таблицу клиента (@lib/kpi-sheet):
 * модуль сервисов и админ-модуль (только apps/admin), раскладка нашего
 * листа, запись таблицы, контракт очереди, тексты причин, типы.
 */
export * from './kpi-sheet.module';
export * from './admin/kpi-sheet-admin.module';
export * from './constants/kpi-sheet.const';
export * from './constants/kpi-sheet-jobs.const';
export * from './constants/kpi-sheet-messages.const';
export * from './services/kpi-sheet-settings.reader';
export * from './services/kpi-sheet-tab.service';
export * from './services/kpi-sheet-writer.service';
export * from './services/kpi-sheet-check.service';
export * from './services/kpi-sheet-status.service';
export * from './services/kpi-sheet-jobs.service';
export * from './types/kpi-sheet-table.type';
export * from './types/kpi-sheet-admin.type';
export { googleSerialDay } from './lib/kpi-sheet-cells.util';
