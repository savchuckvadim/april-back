import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import type { ErPacketCatalogService } from '@app/konstructor/document-generate/infoblocks/er-packet-catalog.service';
import type { ErCatalogPacket } from '@app/konstructor/document-generate/lib/specification-er.util';
import { InitSupplyDto } from '../dto/init-supply.dto';
import type { ArmCommentService } from '../services/rpa-timeline-comment/arm-comment.service';
import type { ComplectCommentService } from '../services/rpa-timeline-comment/complect-comment.service';
import type { ContractCommentService } from '../services/rpa-timeline-comment/contract-comment.service';
import type { GoodsCommentService } from '../services/rpa-timeline-comment/goods-comment.service';
import type { InfoblockConsaltingService } from '../services/rpa-timeline-comment/infoblock/infoblock-consalting.service';
import { InfoblockGeneralService } from '../services/rpa-timeline-comment/infoblock/infoblock-general.service';
import { InfoblockLtService } from '../services/rpa-timeline-comment/infoblock/infoblock-lt.service';
import { InfoblockOtherService } from '../services/rpa-timeline-comment/infoblock/infoblock-other.service';
import { InfoblocksCommentService } from '../services/rpa-timeline-comment/infoblocks-comment.service';
import { InitSupplyTimelineCommentService } from '../services/rpa-timeline-comment/init-supply-timeline-comment.service';
import { RPA_NESTED_BULLET } from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';
import type { ProviderCommentService } from '../services/rpa-timeline-comment/provider-comment.service';
import type { RqCommentService } from '../services/rpa-timeline-comment/rq-comment.service';
import type { TotalSumCommentService } from '../services/rpa-timeline-comment/total-comment.service';

const BUH = 'Пакет Энциклопедий решений для бухгалтера';
const LAW = 'Пакет Энциклопедий решений для юриста';
const CATALOG: ErCatalogPacket[] = [
    { name: BUH, ers: [{ name: 'ЭР. Налоги' }, { name: 'ЭР. Кадры' }] },
    { name: LAW, ers: [{ name: 'ЭР. Госзакупки' }] },
];

const nested = (name: string) => `${RPA_NESTED_BULLET}${name}`;

const makeService = (catalog: ErCatalogPacket[] = CATALOG) => {
    const getPackets = jest.fn().mockResolvedValue(catalog);
    const service = new InitSupplyTimelineCommentService(
        { getArmString: () => '' } as unknown as ArmCommentService,
        {
            getProviderComment: () => Promise.resolve(''),
        } as unknown as ProviderCommentService,
        { getRqComment: () => '' } as unknown as RqCommentService,
        {
            getInfoblockConsaltingComment: () => '',
        } as unknown as InfoblockConsaltingService,
        { getComplectComment: () => '' } as unknown as ComplectCommentService,
        {
            getGoodsComment: () => '',
            getSetsComment: () => '',
        } as unknown as GoodsCommentService,
        new InfoblocksCommentService(
            new InfoblockGeneralService(),
            new InfoblockOtherService(),
            new InfoblockLtService(),
        ),
        { getContractComment: () => '' } as unknown as ContractCommentService,
        {
            getTotalSumComment: () => '',
            getSaleSumComment: () => '',
        } as unknown as TotalSumCommentService,
        { getPackets } as unknown as ErPacketCatalogService,
    );
    return { service, getPackets };
};

const dtoWith = (
    values: Record<string, string | null>,
    variants?: DocumentVariantDto[],
): InitSupplyDto =>
    ({
        contractSpecificationState: {
            items: Object.entries(values).map(([code, value]) => ({
                code: `specification_${code}`,
                value,
            })),
        },
        region: {},
        variants,
    }) as unknown as InitSupplyDto;

const variantWith = (
    title: string,
    groups: Record<string, string[]>,
): DocumentVariantDto =>
    ({
        title,
        rows: [],
        complect: Object.entries(groups).map(([type, names]) => ({
            type,
            value: names.map(name => ({ name, weight: 0.5, checked: true })),
        })),
    }) as unknown as DocumentVariantDto;

const pagesOf = async (dto: InitSupplyDto, catalog?: ErCatalogPacket[]) =>
    (
        await makeService(catalog).service.getTimelineEntries(dto, 'Поставка')
    ).map(entry => entry.description.split('\n'));

describe('комментарий заявки: пакеты энциклопедий решений', () => {
    // gsr 30.12: «Гарант-Главный Бухгалтер», под названием пакета было пусто
    it('состав пакета стоит вложенным списком под названием', async () => {
        const [lines] = await pagesOf(
            dtoWith({
                iblocks: 'Законодательство России\n',
                ers: '',
                ers_packets: BUH,
                ers_in_packets: '',
            }),
        );

        expect(lines).toEqual([
            expect.stringContaining('Информационные блоки:'),
            '• Законодательство России',
            `• [b]${BUH}[/b]`,
            nested('ЭР. Налоги'),
            nested('ЭР. Кадры'),
        ]);
    });

    it('два пакета: у каждого свой список', async () => {
        const [lines] = await pagesOf(
            dtoWith({ iblocks: 'НПА', ers_packets: `${BUH}, ${LAW}` }),
        );

        expect(lines.slice(2)).toEqual([
            `• [b]${BUH}[/b]`,
            nested('ЭР. Налоги'),
            nested('ЭР. Кадры'),
            `• [b]${LAW}[/b]`,
            nested('ЭР. Госзакупки'),
        ]);
    });

    it('состава нет нигде: одно название, пустых пунктов нет', async () => {
        const [lines] = await pagesOf(
            dtoWith({ iblocks: 'НПА', ers_packets: BUH, ers_in_packets: '' }),
            [],
        );

        expect(lines.slice(1)).toEqual(['• НПА', `• [b]${BUH}[/b]`]);
    });

    it('отдельная ЭР из строки состава идёт обычным пунктом', async () => {
        const [lines] = await pagesOf(
            dtoWith({
                iblocks: 'НПА',
                ers: 'ЭР. Госсектор',
                ers_in_packets: 'ЭР. Банкротство\n',
            }),
        );

        expect(lines.slice(1)).toEqual([
            '• НПА',
            '• ЭР. Госсектор',
            '• ЭР. Банкротство',
        ]);
    });

    it('пунктов спецификации нет или они пустые: комментарий собирается', async () => {
        expect(await pagesOf(dtoWith({ iblocks: 'НПА' }))).toEqual([
            [expect.stringContaining('Информационные блоки:'), '• НПА'],
        ]);
        expect(
            await pagesOf(dtoWith({ iblocks: null, ers_packets: null })),
        ).toEqual([['']]);
    });

    it('один вариант: состав раскрыт по его наполнению', async () => {
        const [lines] = await pagesOf(
            dtoWith({ ers_packets: LAW, ers_in_packets: '' }, [
                variantWith('Бухгалтер', { npa: ['НПА'], per: [BUH] }),
            ]),
        );

        expect(lines.slice(1)).toEqual([
            '• НПА',
            `• [b]${BUH}[/b]`,
            nested('ЭР. Налоги'),
            nested('ЭР. Кадры'),
        ]);
    });

    it('страницы вариантов: у каждого свои пакеты, каталог читается один раз', async () => {
        const { service, getPackets } = makeService();

        const pages = await service.getTimelineEntries(
            dtoWith(
                { ers_packets: BUH, ers_in_packets: 'ЭР. Налоги\nЭР. Кадры' },
                [
                    variantWith('Бухгалтер', { npa: ['НПА'], per: [BUH] }),
                    variantWith('Юрист', { npa: ['НПА'], per: [LAW] }),
                    variantWith('Мастер', { npa: ['НПА'] }),
                ],
            ),
            'Поставка',
        );
        // первая запись общая, наполнения в ней нет
        const [sale, buh, law, master] = pages.map(page => page.description);

        expect(sale).toBe('');

        expect(buh).toContain(`• [b]${BUH}[/b]\n${nested('ЭР. Налоги')}`);
        expect(law).toContain(`• [b]${LAW}[/b]\n${nested('ЭР. Госзакупки')}`);
        expect(law).not.toContain('ЭР. Налоги');
        // своего пакета у набора нет: пакет открытого набора сюда не попадает
        expect(master).not.toContain('Пакет');
        expect(master).not.toContain('ЭР.');
        expect(getPackets).toHaveBeenCalledTimes(1);
    });
});
