/** Узел сети в пунктах листа A4 */
export type NetNode = readonly [x: number, y: number];
type Link = readonly [from: number, to: number];
type Face = readonly [a: number, b: number, c: number];

export interface Net {
    links: readonly Link[];
    faces: readonly Face[];
}

/** Фрагмент сети в правом верхнем углу листа: гуще к углу, часть узлов за краем */
export const SHEET_NODES: readonly NetNode[] = [
    [383, 21],
    [409, 12],
    [418, 30],
    [437, 2],
    [459, 25],
    [473, -2],
    [479, 22],
    [479, 38],
    [502, 19],
    [508, 44],
    [518, 56],
    [523, 17],
    [526, 40],
    [537, 58],
    [538, 4],
    [545, 43],
    [549, 14],
    [554, -2],
    [564, 18],
    [571, 3],
    [571, 63],
    [578, 29],
    [586, 44],
    [598, 60],
    [600, -3],
    [602, 13],
];

/** Длиннее этого узлы не соединяются и грань не закрашивается, пункты */
const LINK_REACH = 62;
const FACE_REACH = 50;
/** Соседей у узла */
const NEIGHBOURS = 3;

const distance = ([ax, ay]: NetNode, [bx, by]: NetNode): number =>
    Math.hypot(ax - bx, ay - by);

const nearestOf = (nodes: readonly NetNode[], index: number): number[] =>
    nodes
        .map((node, other) => ({ other, far: distance(nodes[index], node) }))
        .filter(({ other, far }) => other !== index && far < LINK_REACH)
        .sort((a, b) => a.far - b.far)
        .slice(0, NEIGHBOURS)
        .map(({ other }) => other);

const uniqueBy = <T extends readonly number[]>(items: readonly T[]): T[] => [
    ...new Map(
        items.map(item => [[...item].sort((a, b) => a - b).join('-'), item]),
    ).values(),
];

/** Связи узла с ближайшими соседями и грани между ними; повторы убраны */
export const netOf = (nodes: readonly NetNode[]): Net => {
    const near = nodes.map((_, index) => nearestOf(nodes, index));
    const links = near.flatMap((others, index) =>
        others.map((other): Link => [index, other]),
    );
    const faces = near.flatMap((others, index) =>
        others.flatMap((first, place) =>
            others
                .slice(place + 1)
                .filter(
                    second =>
                        distance(nodes[index], nodes[second]) < FACE_REACH &&
                        distance(nodes[first], nodes[second]) < FACE_REACH,
                )
                .map((second): Face => [index, first, second]),
        ),
    );
    return { links: uniqueBy(links), faces: uniqueBy(faces) };
};

const at = (nodes: readonly NetNode[], index: number): string =>
    nodes[index].join(' ');

/** Все связи одним контуром */
export const linksPath = (nodes: readonly NetNode[], { links }: Net): string =>
    links
        .map(([from, to]) => `M${at(nodes, from)} L${at(nodes, to)}`)
        .join(' ');

/** Грани, разложенные по цветам: на каждый цвет один контур */
export const facePaths = (
    nodes: readonly NetNode[],
    { faces }: Net,
    colors: number,
): string[] =>
    Array.from({ length: colors }, (_, color) =>
        faces
            .filter((_, index) => index % colors === color)
            .map(
                ([a, b, c]) =>
                    `M${at(nodes, a)} L${at(nodes, b)} L${at(nodes, c)} Z`,
            )
            .join(' '),
    );
