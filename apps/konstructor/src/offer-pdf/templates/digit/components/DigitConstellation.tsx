import type { FC } from 'react';
import { Circle, Path, Svg } from '@react-pdf/renderer';
import {
    CONSTELLATION_BOX,
    CONSTELLATION_CORE,
    CONSTELLATION_LINKS,
    CONSTELLATION_NODES,
    CONSTELLATION_STARS,
    starPath,
    viewBoxOf,
} from '../lib/digit-print.util';

const LINK_COLOR = '#82BCFF';
const NODE_COLOR = '#B6F2FF';

/** Созвездие с плашки: узлы, связи и звезда в круге */
export const DigitConstellation: FC<{ height: number }> = ({ height }) => {
    const [core, spark] = CONSTELLATION_STARS;
    return (
        <Svg
            width={
                (height * CONSTELLATION_BOX.width) / CONSTELLATION_BOX.height
            }
            height={height}
            viewBox={viewBoxOf(CONSTELLATION_BOX)}
        >
            <Path
                d={CONSTELLATION_LINKS}
                stroke={LINK_COLOR}
                strokeWidth={1.8}
                fill="none"
            />
            <Circle
                cx={CONSTELLATION_CORE.x}
                cy={CONSTELLATION_CORE.y}
                r={CONSTELLATION_CORE.r}
                stroke={LINK_COLOR}
                strokeWidth={1.6}
                fill="none"
            />
            {CONSTELLATION_NODES.map(({ x, y, r }) => (
                <Circle
                    key={`${x}-${y}`}
                    cx={x}
                    cy={y}
                    r={r}
                    fill={NODE_COLOR}
                />
            ))}
            <Path d={starPath(core)} fill="#FFFFFF" />
            <Path d={starPath(spark)} fill={LINK_COLOR} />
        </Svg>
    );
};
