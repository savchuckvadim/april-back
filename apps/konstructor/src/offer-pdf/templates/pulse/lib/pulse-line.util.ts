import { A4 } from '../../kit/theme/offer-pdf-theme';

/** Линия импульса в подвале листа, пункты A4 */
export const PULSE_LINE = {
    left: 46,
    right: A4.width - 46,
    y: 797,
    width: 1.3,
    /** Где ровная линия переходит во всплеск: правее контактов менеджера */
    beat: 462,
} as const;

/** Полоса листа под линию со всплеском: ниже поля набора, до 776 pt */
export const PULSE_BOX = { top: 778, height: 38 } as const;

/** Всплеск: шаг вправо и отклонение от линии, вверх — минус */
const BEAT: ReadonlyArray<readonly [step: number, rise: number]> = [
    [5, -5],
    [10, 0],
    [15, 0],
    [18, 4],
    [24, -18],
    [31, 15],
    [35, 0],
    [41, 0],
    [46, -6],
    [51, 0],
];

/** Всплеск и ровный хвост до поля листа */
export const PULSE_PATH = [
    `M${PULSE_LINE.beat} ${PULSE_LINE.y}`,
    ...BEAT.map(
        ([step, rise]) => `L${PULSE_LINE.beat + step} ${PULSE_LINE.y + rise}`,
    ),
    `H${PULSE_LINE.right}`,
].join(' ');
