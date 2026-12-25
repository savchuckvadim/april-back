import { NotFoundException } from '@nestjs/common';
import {
    EnumPortalAppCode,
    type PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    connectedPortal,
    readerOf,
} from '../../connection-flow/__tests__/connection-flow.fixture';
import type { ConnectionFlowSources } from '../../connection-flow/connection-flow-facts.builder';
import { PORTAL } from '../../people/__tests__/people.fixture';
import { CabinetFeaturesService } from '../cabinet-features.service';
import { featureOf, settingRows } from './features.fixture';

function setup(worlds: readonly ConnectionFlowSources[]) {
    const { reader, calls } = readerOf(worlds);
    const listByPortal = jest.fn().mockResolvedValue(
        settingRows({
            [EnumPortalAppCode.eventSales]: { deal_audit_enabled: true },
        }),
    );
    const service = new CabinetFeaturesService(reader, {
        listByPortal,
    } as unknown as PortalAppSettingsService);
    return { service, calls, listByPortal };
}

describe('CabinetFeaturesService (вкладка «Возможности»)', () => {
    it('факты подключения и настройки — этого портала, по одному чтению', async () => {
        const { service, calls, listByPortal } = setup([connectedPortal()]);

        const portal = await service.read(PORTAL);

        expect(featureOf(portal, 'deal_audit').status).toBe('ready');
        expect(calls.listConnectionPortals).toHaveBeenCalledWith([12n]);
        expect(listByPortal).toHaveBeenCalledTimes(1);
        expect(listByPortal).toHaveBeenCalledWith(12);
    });

    it('портала нет — 404', async () => {
        const { service } = setup([]);
        await expect(service.read(PORTAL)).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});
