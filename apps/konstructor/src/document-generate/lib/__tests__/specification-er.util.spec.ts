import { readErPackets, type ErCatalogPacket } from '../specification-er.util';

const PACKETS = 'specification_ers_packets';
const IN_PACKETS = 'specification_ers_in_packets';
const BUH = 'Пакет Энциклопедий решений для бухгалтера';
const LAW = 'Пакет Энциклопедий решений для юриста';

const catalog: ErCatalogPacket[] = [
    {
        name: BUH,
        title: 'ЭР бухгалтеру',
        ers: [
            { name: 'ЭР. Налоги и взносы', title: 'Налоги и взносы' },
            { name: 'ЭР. Трудовые отношения', title: null },
        ],
    },
    {
        name: LAW,
        title: null,
        ers: [{ name: 'ЭР. Корпоративное право', title: null }],
    },
];

const read = (
    packets: string | undefined,
    inPackets?: string,
    from: ErCatalogPacket[] = catalog,
) =>
    readErPackets(
        [
            { code: PACKETS, value: packets },
            { code: IN_PACKETS, value: inPackets },
        ],
        from,
    );

/**
 * Пакеты ЭР в комментарии заявки и в отчёте о поставке: gsr, комплект
 * «Гарант-Главный Бухгалтер», название пакета было, состава под ним нет.
 */
describe('readErPackets', () => {
    it('строка состава пустая: состав пакета взят из каталога', () => {
        expect(read(BUH, '')).toEqual({
            packets: [
                {
                    name: BUH,
                    ers: ['ЭР. Налоги и взносы', 'ЭР. Трудовые отношения'],
                },
            ],
            separateErs: [],
        });
    });

    it.each([
        ['через запятую, как в форме договора', `${BUH}, ${LAW}`],
        ['построчно, как у варианта', `${BUH}\n${LAW}\n`],
    ])('два пакета %s: у каждого свой список', (_label, value) => {
        expect(read(value).packets).toEqual([
            {
                name: BUH,
                ers: ['ЭР. Налоги и взносы', 'ЭР. Трудовые отношения'],
            },
            { name: LAW, ers: ['ЭР. Корпоративное право'] },
        ]);
    });

    it('пакет узнаётся по заголовку, регистр и пробелы не важны', () => {
        expect(read(' эр  Бухгалтеру ').packets[0].ers).toHaveLength(2);
    });

    it('отдельная ЭР без веса в пакет не входит и отдаётся отдельно', () => {
        const { packets, separateErs } = read(
            BUH,
            'Налоги и взносы\nЭР. Банкротство\n',
        );

        expect(packets[0].ers).toHaveLength(2);
        expect(separateErs).toEqual(['ЭР. Банкротство']);
        expect(read('', 'ЭР. Банкротство')).toEqual({
            packets: [],
            separateErs: ['ЭР. Банкротство'],
        });
    });

    it('в каталоге пакета нет: строка заявки ему не приписывается', () => {
        expect(read(BUH, 'ЭР 1\nЭР 2', [])).toEqual({
            packets: [{ name: BUH, ers: [] }],
            separateErs: ['ЭР 1', 'ЭР 2'],
        });
    });

    it('состав взять негде: остаются одни названия', () => {
        expect(read(`${BUH}, ${LAW}`, '', [])).toEqual({
            packets: [
                { name: BUH, ers: [] },
                { name: LAW, ers: [] },
            ],
            separateErs: [],
        });
    });

    it('пакетов нет: пусто при пустых значениях, без пунктов и без спецификации', () => {
        const empty = { packets: [], separateErs: [] };

        expect(read(undefined)).toEqual(empty);
        expect(read('', '\n')).toEqual(empty);
        expect(readErPackets([], catalog)).toEqual(empty);
        expect(readErPackets(undefined, catalog)).toEqual(empty);
    });
});
