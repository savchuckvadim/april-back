import {
    COMPONENT_REASON_AWAITING_APPROVAL,
    InstallComponentState,
    MarketplaceComponentType,
    parsePlacementComponentCode,
    WidgetCatalogItem,
} from '@lib/marketplace-core';
import { widgetPlaceName } from '@lib/vendor-settings';
import {
    COMPONENT_REASON_BITRIX_ARCHIVE,
    SALES_SMART_SCENARIOS,
} from '../config/marketplace-manifest';

/**
 * Как компонент установки показать человеку в кабинете внутри Битрикс24:
 * название вместо кода и что показывать вообще не нужно.
 */

type ComponentKey = Pick<
    InstallComponentState,
    'component_type' | 'component_code'
>;

/** Агрегат оси сущностей — одна строка вместо полутора десятков шагов. */
const ENTITIES_TITLE = 'Поля, смарт-процессы и справочники';

/** Чего портал, заведённый вручную, от установки приложения не ждёт. */
const NOT_FOR_MANUAL_PORTAL: readonly string[] = [
    COMPONENT_REASON_AWAITING_APPROVAL,
    COMPONENT_REASON_BITRIX_ARCHIVE,
];

/**
 * Название компонента для человека. null — внутренний шаг установки
 * (`smart:cold`, `deal_fields:sales`): о нём говорит общая строка оси.
 */
export function cabinetComponentTitle(
    component: ComponentKey,
    catalog: readonly WidgetCatalogItem[],
): string | null {
    switch (component.component_type as MarketplaceComponentType) {
        case MarketplaceComponentType.PLACEMENT:
            return placementTitle(component.component_code, catalog);
        case MarketplaceComponentType.SMART_SCENARIO:
            return (
                SALES_SMART_SCENARIOS.find(
                    scenario => scenario.code === component.component_code,
                )?.title ?? null
            );
        case MarketplaceComponentType.PBX_ENTITIES:
            return component.component_code === '' ? ENTITIES_TITLE : null;
        default:
            return null;
    }
}

/** «ОП Звонки — Вкладка в карточке сделки»; виджета уже нет в каталоге — null. */
function placementTitle(
    componentCode: string,
    catalog: readonly WidgetCatalogItem[],
): string | null {
    const parsed = parsePlacementComponentCode(componentCode);
    if (!parsed) return null;
    const widget = catalog.find(item => item.code === parsed.widgetCode);
    return widget ? `${widget.title} — ${widgetPlaceName(parsed.place)}` : null;
}

/**
 * Портал завели в админке (статуса допуска нет): сущности ему ставят
 * вручную, архива сценариев из Маркета не будет. Строки «после одобрения» и
 * «устанавливается Битриксом» обещали бы то, чего не случится.
 */
export function isCabinetComponentRelevant(
    component: Pick<InstallComponentState, 'reason_code'>,
    approvalStatus: string | null,
): boolean {
    return (
        approvalStatus !== null ||
        !NOT_FOR_MANUAL_PORTAL.includes(component.reason_code ?? '')
    );
}
