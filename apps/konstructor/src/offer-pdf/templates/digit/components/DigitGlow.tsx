import type { FC } from 'react';
import { Circle, Defs, RadialGradient, Stop, Svg } from '@react-pdf/renderer';

/**
 * Голубое свечение под дорожками титульника. Уходит в белый цвет листа: круг с
 * прозрачным краем часть просмотрщиков заливает сплошь. До границы рисунка круг не
 * доходит: в точке касания обрезка оставляла серую чёрточку.
 */
export const DigitGlow: FC<{ size: number }> = ({ size }) => (
    <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
            <RadialGradient id="digit-glow" cx="0.5" cy="0.5" r="0.5">
                <Stop offset="0%" stopColor="#AFE2F9" />
                <Stop offset="50%" stopColor="#DDF2FC" />
                <Stop offset="100%" stopColor="#FFFFFF" />
            </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={49} fill="url(#digit-glow)" />
    </Svg>
);
