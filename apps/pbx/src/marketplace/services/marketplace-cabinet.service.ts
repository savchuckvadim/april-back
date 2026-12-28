import { Injectable, NotFoundException } from '@nestjs/common';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import {
    InstallComponentState,
    MarketplaceComponentStateRepository,
    WidgetCatalogItem,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { computePortalSessionState } from './marketplace-session.service';
import {
    CabinetComponentDto,
    CabinetSummaryDto,
} from '../dto/marketplace-cabinet.dto';
import {
    cabinetComponentTitle,
    isCabinetComponentRelevant,
} from '../lib/cabinet-component-view.util';

/**
 * Сводка кабинета: состояние допуска + продукты портала + статусы
 * компонентов установки. Один запрос фронта на экран active
 * («Мои продукты» и «Статус установки» вместо статики).
 */
@Injectable()
export class MarketplaceCabinetService {
    private readonly appCode = BITRIX_APP_CODES.GARANT as string;

    constructor(
        private readonly repository: MarketplaceInstallRepository,
        private readonly componentState: MarketplaceComponentStateRepository,
        private readonly widgets: WidgetCatalogService,
    ) {}

    async getSummary(memberId: string): Promise<CabinetSummaryDto> {
        const install = await this.repository.findInstallWithClient(
            memberId,
            this.appCode,
        );
        if (!install || install.uninstalled_at) {
            throw new NotFoundException('Установка приложения не найдена');
        }
        const portal = install.portals;

        const [products, components, catalog] = await Promise.all([
            this.repository.findPortalProducts(portal.id),
            this.componentState.findComponents({ installId: install.id }),
            this.widgets.catalog(),
        ]);

        return {
            state: computePortalSessionState(
                portal.approval_status,
                portal.client_id,
            ),
            ...(portal.clients
                ? {
                      organization: {
                          name: portal.clients.name,
                          email: portal.clients.email ?? undefined,
                      },
                  }
                : {}),
            products: products.map(product => ({
                code: product.product_code,
                status: product.status,
                activatedAt: product.activated_at?.toISOString(),
            })),
            components: components
                .filter(component =>
                    isCabinetComponentRelevant(
                        component,
                        portal.approval_status,
                    ),
                )
                .map(component => toComponentDto(component, catalog)),
            installStatus: install.install_status,
        };
    }
}

function toComponentDto(
    component: InstallComponentState,
    catalog: readonly WidgetCatalogItem[],
): CabinetComponentDto {
    return {
        productCode: component.product_code,
        componentType: component.component_type,
        componentCode: component.component_code,
        title: cabinetComponentTitle(component, catalog),
        status: component.status,
        reasonCode: component.reason_code ?? undefined,
    };
}
