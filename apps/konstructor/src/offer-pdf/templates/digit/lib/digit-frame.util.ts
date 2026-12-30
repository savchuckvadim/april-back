import { A4 } from '../../kit/theme/offer-pdf-theme';
import type { PrintDot } from './digit-print.util';

/** Рамка листа в пунктах A4 */

/** Линия с точкой в левом поле */
export const RAIL = {
    x: 11.3,
    top: 12.7,
    bottom: 829,
    width: 1.5,
    dot: 240,
} as const;

export const FRAME_COLOR = '#8DB0F5';
export const FRAME_LINE = 0.9;

const RIGHT = A4.width - RAIL.x;

/** Уголок принта в правом нижнем углу титульника */
export const CORNER_PATH = `M${RIGHT} 791 V${RAIL.bottom} H545`;

/**
 * Черта подвала дорожкой микросхемы: от поля набора вправо, ступенями вверх над
 * номером страницы и вниз по правому полю в уголок; рядом две короткие дорожки.
 */
export const TRACE_PATHS: readonly string[] = [
    `M46 797 H404 L412 789 H500 L508 781 H${RIGHT} V${RAIL.bottom} H545`,
    'M428 789 L436 781 H470',
    `M330 822 H470 L477 ${RAIL.bottom} H520`,
];

export const TRACE_NODES: readonly PrintDot[] = [
    { x: 404, y: 797, r: 2.1 },
    { x: 500, y: 789, r: 2.1 },
    { x: 470, y: 781, r: 1.7 },
    { x: 330, y: 822, r: 1.7 },
    { x: 520, y: RAIL.bottom, r: 1.7 },
];

export const TRACE_STAR: PrintDot = { x: 566, y: 803, r: 6.5 };
