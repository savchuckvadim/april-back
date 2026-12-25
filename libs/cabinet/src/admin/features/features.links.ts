import type { PortalAppSettingGroupCode } from '@lib/portal-lib/store/app-settings/lib/app-setting-groups';
import {
    CONNECTION_FLOW_STEP_TITLES,
    type ConnectionFlowStepCode,
} from '../connection-flow/connection-flow.constants';
import type { FeatureLink } from './features.constants';

const WIDGETS_STEP: ConnectionFlowStepCode = 'widgets';

/**
 * Страницы карточки портала в админке, где сегодня ставится то, что нужно
 * возможности. Одно место: сменится маршрут фронта — правится здесь.
 */
export const FEATURE_LINKS = {
    /** Шаг мастера подключения «Виджеты». */
    widgets: (portalId: number): FeatureLink => ({
        title: `Подключение: шаг «${CONNECTION_FLOW_STEP_TITLES[WIDGETS_STEP]}»`,
        href: `/portal/${portalId}/connection?step=${WIDGETS_STEP}`,
    }),
    /** Вкладка «Настройки», открытая на разделе этой группы. */
    settings: (
        portalId: number,
        group: PortalAppSettingGroupCode,
    ): FeatureLink => ({
        title: 'Настройки портала',
        href: `/portal/${portalId}/app-settings#group-${group}`,
    }),
    entities: (portalId: number): FeatureLink => ({
        title: 'Поля и сущности портала',
        href: `/portal/${portalId}/pbx`,
    }),
} as const;
