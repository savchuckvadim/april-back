import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Строгость предупреждений конструктора о составе комплекта (ключи
 * `alert_level_*` приложения konstructor). Две группы: наполнение (вес,
 * неизменяемый комплект, пакеты ЭР, срок академии) и Legal Tech (несобранные
 * пакеты); у каждой своё значение для отдела продаж и отдела сервиса.
 * Правила считает и показывает фронт, сервер по ним ничего не запрещает.
 */
export const KONSTRUCTOR_ALERT_LEVELS = [
    'warnings',
    'errors',
    'block',
] as const;
export type KonstructorAlertLevel = (typeof KONSTRUCTOR_ALERT_LEVELS)[number];

/** Прежний вид: предупреждения жёлтым, работа не останавливается. */
export const KONSTRUCTOR_ALERT_LEVEL_DEFAULT: KonstructorAlertLevel =
    'warnings';

/** Варианты строгости для админки. */
export const KONSTRUCTOR_ALERT_LEVEL_OPTIONS = [
    { code: 'warnings', name: 'Предупреждения: жёлтым, как было' },
    { code: 'errors', name: 'Ошибки: красным, пульсируют' },
    {
        code: 'block',
        name: 'Не пропускать: красным, следующий шаг закрыт',
    },
] as const satisfies readonly (PortalAppSettingOption & {
    code: KonstructorAlertLevel;
})[];
