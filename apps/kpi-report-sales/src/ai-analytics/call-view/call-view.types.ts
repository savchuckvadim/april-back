import type { CallViewSettings } from '@lib/portal-lib/store/app-settings';

/**
 * Вид разбора для конкретного ответа: настройки портала и решение по
 * рекомендациям для этого зрителя. Этот же объект уходит в ответ полем
 * `view` страницы звонка и списка «Разборы звонков».
 */
export interface CallView extends CallViewSettings {
    /** Тексты рекомендаций отданы этому зрителю. */
    recommendationsShown: boolean;
}
