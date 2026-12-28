import { PrismaService } from '@/core';
import {
    MarketplaceComponentStateRepository,
    PLACEMENTS_DROPPED_REASON,
} from '../marketplace-component-state.repository';

describe('MarketplaceComponentStateRepository.markPlacementsDropped', () => {
    it('сбрасывает только стоящие виджеты этой установки', async () => {
        const updateMany = jest.fn().mockResolvedValue({ count: 2 });
        const repository = new MarketplaceComponentStateRepository({
            marketplace_install_components: { updateMany },
        } as unknown as PrismaService);

        await repository.markPlacementsDropped('install-uuid');

        expect(updateMany).toHaveBeenCalledTimes(1);
        expect(updateMany).toHaveBeenCalledWith({
            where: {
                marketplace_install_id: 'install-uuid',
                component_type: 'placement',
                status: 'installed',
            },
            data: {
                status: 'pending',
                reason_code: PLACEMENTS_DROPPED_REASON,
                error_detail: null,
                updated_at: expect.any(Date) as Date,
            },
        });
    });
});
