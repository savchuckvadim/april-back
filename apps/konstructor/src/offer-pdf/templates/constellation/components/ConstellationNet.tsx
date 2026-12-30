import type { FC } from 'react';
import { Circle, Path, Svg } from '@react-pdf/renderer';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import {
    facePaths,
    linksPath,
    netOf,
    SHEET_NODES,
} from '../lib/constellation-net.util';

/** Высота полосы с сетью: до поля набора */
const HEIGHT = 80;

const NODE_COLOR = '#1C72C9';
const LINK_COLOR = '#86BDEB';
const FACE_COLORS = ['#2B8FE6', '#7C6CF2', '#26C1E4'];
/** Каждый такой узел крупный и полый */
const RING_STEP = 4;

const NET = netOf(SHEET_NODES);
const LINKS = linksPath(SHEET_NODES, NET);
const FACES = facePaths(SHEET_NODES, NET, FACE_COLORS.length);

/** Фрагмент сети узлов в правом верхнем углу листа */
export const ConstellationNet: FC = () => (
    <Svg width={A4.width} height={HEIGHT} viewBox={`0 0 ${A4.width} ${HEIGHT}`}>
        {FACES.map((d, index) => (
            <Path
                key={FACE_COLORS[index]}
                d={d}
                fill={FACE_COLORS[index]}
                fillOpacity={0.14}
            />
        ))}
        <Path d={LINKS} stroke={LINK_COLOR} strokeWidth={0.6} fill="none" />
        {SHEET_NODES.map(([x, y], index) =>
            index % RING_STEP ? (
                <Circle
                    key={`${x}-${y}`}
                    cx={x}
                    cy={y}
                    r={1.3}
                    fill={NODE_COLOR}
                />
            ) : (
                <Circle
                    key={`${x}-${y}`}
                    cx={x}
                    cy={y}
                    r={2.2}
                    fill="#FFFFFF"
                    stroke={NODE_COLOR}
                    strokeWidth={0.9}
                />
            ),
        )}
    </Svg>
);
