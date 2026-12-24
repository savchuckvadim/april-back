/**
 * @lib/data-import — импорт базы клиентов из xlsx/csv: шаблон, разбор,
 * нормализация, склейка строк в компании (контакты не склеиваются), словарь конкурентов,
 * предпросмотр. Чистая логика без Битрикса и Nest: её используют ручки
 * kpi-report-sales и (этап 3) очередь записи.
 */
export * from './columns/import-column.const';
export * from './columns/header-match.util';
export * from './template/import-template.builder';
export * from './parse/import-file.parser';
export * from './parse/csv/csv-decode.util';
export * from './parse/csv/csv-tokenize.util';
export * from './normalize/phone-cell.util';
export * from './normalize/email-cell.util';
export * from './normalize/inn.util';
export * from './normalize/person-name.util';
export * from './normalize/money.util';
export * from './normalize/import-row.normalizer';
export * from './competitor/competitor-match.util';
export * from './competitor/competitor-brand.util';
export * from './group/import-draft.types';
export * from './group/company-group.builder';
export * from './group/contact-merge.util';
export * from './preview/import-preview.types';
export * from './preview/import-preview.builder';
export * from './import-analysis';
export * from './duplicates/import-duplicates.types';
export * from './duplicates/import-duplicates.builder';
export * from './shared/data-import.error';
export * from './shared/issue.types';
export * from './write/import-field-target.const';
export * from './write/import-write.types';
export * from './write/import-bitrix-values.util';
export * from './write/import-company-fields.builder';
export * from './write/import-contact-fields.builder';
export * from './write/import-company-commands.builder';
export * from './write/import-write-plan.builder';
export * from './write/import-merge-target.util';
export * from './write/import-batch-outcome.util';
export * from './field-map/company-live-field';
export * from './field-map/import-own-field';
export * from './field-map/import-field-map.edit';
export * from './field-map/import-field-report';
export * from './field-map/import-column-destination.const';
export * from './field-map/import-column-report';
