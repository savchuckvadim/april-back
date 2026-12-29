import { InfoblockEntity } from '@lib/garant/infoblock';
import { ComplectDto } from '@app/konstructor/document-generate';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { InfoblocksRenderDataService } from '@app/konstructor/document-generate/infoblocks/infoblock-render-data.service';

/**
 * Консалтинг в КП: «Советы экспертов» и «Горячая Линия» не обязаны быть
 * инфоблоками, их имя берётся из строки наполнения.
 */
const consultingGroup = (): ComplectDto[] =>
    [
        {
            groupsName: 'Правовой консалтинг',
            type: INFOBLOCK_GROUP_TYPE.CONSULTING,
            value: [
                {
                    code: 'hotline',
                    name: 'Горячая Линия',
                    title: 'Горячая Линия',
                    checked: true,
                    weight: 0,
                },
                {
                    code: 'sovex',
                    name: 'Советы экспертов',
                    title: 'Советы экспертов. Проверки, налоги, право',
                    checked: true,
                    weight: 1,
                },
            ],
        },
    ] as unknown as ComplectDto[];

describe('InfoblocksRenderDataService: консалтинг', () => {
    it('sovex без инфоблока печатается по имени из наполнения', async () => {
        const infoblocks = {
            getInfoblocksByCodse: jest.fn(() => Promise.resolve([])),
        };
        const service = new InfoblocksRenderDataService(infoblocks as never);
        const data = await service.getGroupsSeparatedData(consultingGroup());
        expect(data.Consalting.map(item => item.name)).toEqual([
            'Горячая Линия',
            'Советы экспертов. Проверки, налоги, право',
        ]);
    });

    it('sovex как инфоблок берёт имя и описание из каталога', async () => {
        const sovex = Object.assign(new InfoblockEntity(), {
            code: 'sovex',
            name: 'Советы экспертов',
            shortDescription: 'Кратко',
            descriptionForSale: 'Средне',
            description: 'Много',
        });
        const infoblocks = {
            getInfoblocksByCodse: jest.fn(() => Promise.resolve([sovex])),
        };
        const service = new InfoblocksRenderDataService(infoblocks as never);
        const data = await service.getGroupsSeparatedData(consultingGroup());
        expect(data.Consalting[1]).toMatchObject({
            name: 'Советы экспертов',
            smallDescription: 'Кратко',
            bigDescription: 'Много',
        });
    });
});
