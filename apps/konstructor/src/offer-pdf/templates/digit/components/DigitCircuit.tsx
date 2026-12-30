import type { FC } from 'react';
import { Circle, Path, Svg } from '@react-pdf/renderer';
import {
    CIRCUIT_BOX,
    CIRCUIT_NODES,
    CIRCUIT_SEGMENTS,
    CIRCUIT_STARS,
    NODE_COLOR,
    STAR_COLOR,
    starPath,
    viewBoxOf,
} from '../lib/digit-print.util';

/** Дорожки микросхемы из принта клиента */
export const DigitCircuit: FC<{ width: number }> = ({ width }) => (
    <Svg
        width={width}
        height={(width * CIRCUIT_BOX.height) / CIRCUIT_BOX.width}
        viewBox={viewBoxOf(CIRCUIT_BOX)}
    >
        {CIRCUIT_SEGMENTS.map(({ d, color }) => (
            <Path key={d} d={d} stroke={color} strokeWidth={2.4} fill="none" />
        ))}
        {CIRCUIT_NODES.map(({ x, y, r }) => (
            <Circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={NODE_COLOR} />
        ))}
        {CIRCUIT_STARS.map(star => (
            <Path key={star.x} d={starPath(star)} fill={STAR_COLOR} />
        ))}
    </Svg>
);
