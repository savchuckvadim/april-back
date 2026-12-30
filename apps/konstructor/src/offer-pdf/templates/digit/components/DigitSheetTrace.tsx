import type { FC } from 'react';
import { Circle, Path } from '@react-pdf/renderer';
import {
    FRAME_COLOR,
    FRAME_LINE,
    TRACE_NODES,
    TRACE_PATHS,
    TRACE_STAR,
} from '../lib/digit-frame.util';
import { NODE_COLOR, STAR_COLOR, starPath } from '../lib/digit-print.util';

/** Дорожка микросхемы вместо черты подвала: обходит номер страницы и уходит в уголок */
export const DigitSheetTrace: FC = () => (
    <>
        {TRACE_PATHS.map(d => (
            <Path
                key={d}
                d={d}
                stroke={FRAME_COLOR}
                strokeWidth={FRAME_LINE}
                fill="none"
            />
        ))}
        {TRACE_NODES.map(({ x, y, r }) => (
            <Circle key={x} cx={x} cy={y} r={r} fill={NODE_COLOR} />
        ))}
        <Path d={starPath(TRACE_STAR)} fill={STAR_COLOR} />
    </>
);
