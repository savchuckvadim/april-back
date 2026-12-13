// Публичный API библиотеки графика портала (вынесена из
// apps/event-sales/src/shared/working-hours 12.12.2026): модель графика и
// чистые функции рабочего времени, сервис чтения графика портала с кэшем,
// модуль для новых потребителей.
export * from './working-hours.model';
export * from './working-minutes.util';
export * from './working-day-start.util';
export * from './portal-working-hours.service';
export * from './portal-working-hours.module';
