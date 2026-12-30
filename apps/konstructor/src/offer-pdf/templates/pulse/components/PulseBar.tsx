import type { FC } from 'react';
import { Defs, LinearGradient, Rect, Stop, Svg } from '@react-pdf/renderer';

export interface PulseBarProps {
    width: number;
    height: number;
}

/** Блик у нижнего края: из цвета капсулы в свет и обратно, без прозрачности */
const FLARE = { inset: 26, bottom: 4.2, height: 1.2 } as const;

/** Тёмная шапка-капсула, как меню на сайте, с бликом света под текстом */
export const PulseBar: FC<PulseBarProps> = ({ width, height }) => (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <Defs>
            <LinearGradient id="pulse-bar" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor="#06091A" />
                <Stop offset="60%" stopColor="#0C1E4E" />
                <Stop offset="100%" stopColor="#0A1433" />
            </LinearGradient>
            <LinearGradient id="pulse-flare" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor="#070B1F" />
                <Stop offset="42%" stopColor="#C98A3A" />
                <Stop offset="60%" stopColor="#FFF0CB" />
                <Stop offset="76%" stopColor="#E0663A" />
                <Stop offset="100%" stopColor="#0A1536" />
            </LinearGradient>
        </Defs>
        <Rect
            x={0}
            y={0}
            width={width}
            height={height}
            rx={height / 2}
            fill="url(#pulse-bar)"
        />
        <Rect
            x={FLARE.inset}
            y={height - FLARE.bottom - FLARE.height}
            width={width - FLARE.inset * 2}
            height={FLARE.height}
            fill="url(#pulse-flare)"
        />
    </Svg>
);
