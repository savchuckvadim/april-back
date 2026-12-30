/**
 * Принт вордовского шаблона клиента, снятый с картинки в точках её сетки
 * (1688 × 2184): дорожки микросхемы в правом нижнем углу и созвездие на плашке.
 */
export interface PrintPoint {
    x: number;
    y: number;
}

export interface PrintDot extends PrintPoint {
    r: number;
}

export interface PrintBox extends PrintPoint {
    width: number;
    height: number;
}

/** Узлы и звёзды дорожек */
export const NODE_COLOR = '#8BA9F6';
export const STAR_COLOR = '#93A6FF';

/** Точка принта в пунктах листа A4: ширина листа шаблона = ширине A4 */
export const PRINT_SCALE = 595.28 / 1688;

type Trace = ReadonlyArray<readonly [number, number]>;

/** Дорожки слева направо, ломаными */
const TRACES: readonly Trace[] = [
    [
        [1092, 2104],
        [1215, 2104],
        [1291, 2029],
        [1394, 2029],
        [1465, 1955],
        [1571, 1955],
        [1628, 1898],
    ],
    [
        [1311, 2029],
        [1311, 1965],
        [1378, 1916],
        [1475, 1916],
    ],
    [
        [1148, 2144],
        [1261, 2144],
        [1334, 2069],
        [1428, 2069],
        [1499, 1993],
        [1622, 1993],
    ],
    [
        [1284, 2152],
        [1362, 2104],
        [1489, 2104],
        [1561, 2025],
        [1652, 2025],
    ],
];

export const CIRCUIT_BOX: PrintBox = {
    x: 1084,
    y: 1890,
    width: 576,
    height: 270,
};

export const CIRCUIT_NODES: readonly PrintDot[] = [
    { x: 1215, y: 2104, r: 6 },
    { x: 1291, y: 2029, r: 7 },
    { x: 1465, y: 1955, r: 6 },
    { x: 1571, y: 1955, r: 7.5 },
    { x: 1378, y: 1916, r: 6 },
    { x: 1334, y: 2069, r: 6 },
    { x: 1499, y: 1993, r: 7.5 },
    { x: 1489, y: 2104, r: 7.5 },
];

export const CIRCUIT_STARS: readonly PrintDot[] = [
    { x: 1429, y: 1945, r: 16 },
    { x: 1549, y: 2047, r: 24 },
];

/** Цвет дорожки: сиреневый у левого края, голубой у правого */
const TRACE_FROM = [228, 226, 251];
const TRACE_TO = [121, 185, 243];

const traceColor = (x: number): string => {
    const share = (x - CIRCUIT_BOX.x) / CIRCUIT_BOX.width;
    const mixed = TRACE_FROM.map((from, index) =>
        Math.round(from + (TRACE_TO[index] - from) * share),
    );
    return `rgb(${mixed.join(', ')})`;
};

export interface TraceSegment {
    d: string;
    color: string;
}

/** Дорожки отрезками, у каждого свой цвет: градиента на линии react-pdf не рисует */
export const CIRCUIT_SEGMENTS: readonly TraceSegment[] = TRACES.flatMap(trace =>
    trace.slice(1).map(([x, y], index) => {
        const [fromX, fromY] = trace[index];
        return {
            d: `M${fromX} ${fromY} L${x} ${y}`,
            color: traceColor((fromX + x) / 2),
        };
    }),
);

/** Созвездие на плашке: узлы, связи, звезда в круге */
export const CONSTELLATION_BOX: PrintBox = {
    x: 560,
    y: 228,
    width: 290,
    height: 156,
};

export const CONSTELLATION_CORE: PrintDot = { x: 725, y: 320, r: 44 };

export const CONSTELLATION_STARS: readonly PrintDot[] = [
    { x: 725, y: 320, r: 29 },
    { x: 826, y: 247, r: 15 },
];

export const CONSTELLATION_NODES: readonly PrintDot[] = [
    { x: 572, y: 310, r: 4 },
    { x: 625, y: 262, r: 5 },
    { x: 669, y: 303, r: 5 },
    { x: 617, y: 367, r: 4 },
    { x: 689, y: 278, r: 4 },
    { x: 741, y: 242, r: 4 },
    { x: 804, y: 278, r: 5 },
    { x: 788, y: 351, r: 4 },
    { x: 725, y: 371, r: 5 },
    { x: 669, y: 345, r: 4 },
];

/** Связи созвездия одним контуром */
export const CONSTELLATION_LINKS = [
    'M572 310 L625 262 L669 303 L572 310 L617 367 L669 303 L689 278 L741 242 L804 278 L788 351 L725 371 L669 345 L617 367',
    'M669 303 L669 345 L725 320 L689 278',
    'M741 242 L725 320 L804 278',
    'M788 351 L725 320 L725 371',
].join(' ');

/** Доля радиуса, на которой лежат внутренние углы звезды */
const STAR_WAIST = 0.22;

/** Четырёхлучевая звезда принта */
export const starPath = ({ x, y, r }: PrintDot): string => {
    const waist = r * STAR_WAIST;
    return [
        `M${x} ${y - r}`,
        `L${x + waist} ${y - waist}`,
        `L${x + r} ${y}`,
        `L${x + waist} ${y + waist}`,
        `L${x} ${y + r}`,
        `L${x - waist} ${y + waist}`,
        `L${x - r} ${y}`,
        `L${x - waist} ${y - waist}`,
        'Z',
    ].join(' ');
};

export const viewBoxOf = ({ x, y, width, height }: PrintBox): string =>
    `${x} ${y} ${width} ${height}`;
