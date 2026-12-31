import type { InfoblockService } from '@lib/garant/infoblock';
import { ErPacketCatalogService } from '../er-packet-catalog.service';

const serviceWith = (getPackagesByGroup: jest.Mock): ErPacketCatalogService =>
    new ErPacketCatalogService({
        getPackagesByGroup,
    } as unknown as InfoblockService);

describe('ErPacketCatalogService', () => {
    it('пакеты группы per с названиями вложенных ЭР', async () => {
        const getPackagesByGroup = jest.fn().mockResolvedValue([
            {
                name: 'Пакет бухгалтеру',
                title: null,
                packageInfoblocks: [{ name: 'ЭР. Налоги', title: 'Налоги' }],
            },
            { name: 'Пакет юристу', title: 'Юристу' },
        ]);

        expect(await serviceWith(getPackagesByGroup).getPackets()).toEqual([
            {
                name: 'Пакет бухгалтеру',
                title: null,
                ers: [{ name: 'ЭР. Налоги', title: 'Налоги' }],
            },
            { name: 'Пакет юристу', title: 'Юристу', ers: [] },
        ]);
        expect(getPackagesByGroup).toHaveBeenCalledWith('per');
    });

    it('каталог не прочитан: список пуст, документ собирается дальше', async () => {
        const service = serviceWith(
            jest.fn().mockRejectedValue(new Error('база недоступна')),
        );

        expect(await service.getPackets()).toEqual([]);
    });
});
