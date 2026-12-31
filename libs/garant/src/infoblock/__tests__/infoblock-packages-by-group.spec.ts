import { InfoblockPrismaRepository } from '../infoblock.prisma.repository';

const row = (id: number, code: string, name: string) => ({
    id: BigInt(id),
    code,
    name,
    title: null,
});

describe('InfoblockPrismaRepository.findPackagesByGroup', () => {
    it('пакеты группы приходят вместе со своим составом', async () => {
        const findMany = jest.fn().mockResolvedValue([
            {
                ...row(1, 'perbuh', 'Пакет бухгалтеру'),
                infoblock_package_package_idToinfoblocks: [
                    {
                        infoblocks_infoblock_package_infoblock_idToinfoblocks:
                            row(10, 'ertax', 'Налоги'),
                    },
                ],
            },
            {
                ...row(2, 'perur', 'Пакет юристу'),
                infoblock_package_package_idToinfoblocks: [],
            },
        ]);
        const repository = new InfoblockPrismaRepository({
            infoblock: { findMany },
        } as never);

        const packages = await repository.findPackagesByGroup('per');

        expect(findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { group: { code: 'per' } } }),
        );
        expect(
            packages.map(item => [
                item.code,
                item.packageInfoblocks?.map(block => block.code),
            ]),
        ).toEqual([
            ['perbuh', ['ertax']],
            ['perur', []],
        ]);
    });
});
