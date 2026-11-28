/**
 * Общий для текстов паспорта звонка помощник: обрезка строки с многоточием.
 * Вынесен из call-context-render.util, чтобы им пользовались и печать
 * истории звонков (без циклического импорта).
 */
export const trim = (value: string, max: number): string =>
    value.length > max ? `${value.slice(0, max)}…` : value;
