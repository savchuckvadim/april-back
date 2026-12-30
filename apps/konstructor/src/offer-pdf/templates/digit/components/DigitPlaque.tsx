import type { FC, ReactNode } from 'react';
import {
    Defs,
    LinearGradient,
    Rect,
    Stop,
    StyleSheet,
    Svg,
    View,
} from '@react-pdf/renderer';
import { DigitConstellation } from './DigitConstellation';

export interface DigitPlaqueProps {
    width: number;
    height: number;
    /** id градиента: на листе бывает и крупная, и мелкая плашка */
    id: string;
    /** Надпись слева; справа всегда созвездие */
    children: ReactNode;
}

/** Скругление плашки и поле вокруг созвездия в долях её высоты, как на принте */
const RADIUS = 0.142;
const INSET = 0.1;
/** Поле слева от надписи: у мелкой плашки доля высоты дала бы слишком мало */
const textInset = (height: number): number => Math.max(10, height * 0.2);

const styles = StyleSheet.create({
    background: { position: 'absolute', top: 0, left: 0 },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: '100%',
    },
});

/** Сине-фиолетовая плашка: надпись слева, созвездие справа */
export const DigitPlaque: FC<DigitPlaqueProps> = ({
    width,
    height,
    id,
    children,
}) => (
    <View style={{ width, height }}>
        <Svg
            style={styles.background}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
        >
            <Defs>
                <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0%" stopColor="#0A62F7" />
                    <Stop offset="50%" stopColor="#4A48FE" />
                    <Stop offset="100%" stopColor="#9A33F4" />
                </LinearGradient>
            </Defs>
            <Rect
                x={0}
                y={0}
                width={width}
                height={height}
                rx={height * RADIUS}
                fill={`url(#${id})`}
            />
        </Svg>
        <View
            style={[
                styles.row,
                {
                    paddingLeft: textInset(height),
                    paddingRight: height * INSET,
                },
            ]}
        >
            <View>{children}</View>
            <DigitConstellation height={height * (1 - INSET * 1.5)} />
        </View>
    </View>
);
