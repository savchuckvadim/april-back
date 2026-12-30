import type { FC } from 'react';
import { StyleSheet, View } from '@react-pdf/renderer';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import { PULSE_BOX } from '../lib/pulse-line.util';
import { PulseBar } from './PulseBar';
import { PulseLine } from './PulseLine';

/** Капсула шире поля набора: шапка листа лежит на ней */
const BAR = { x: 28, y: 18, height: 40 } as const;

const styles = StyleSheet.create({
    sheet: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: A4.width,
        height: A4.height,
    },
    bar: { position: 'absolute', top: BAR.y, left: BAR.x },
    line: { position: 'absolute', top: PULSE_BOX.top, left: 0 },
});

/** Подложка листов «Импульса»: капсула под шапкой и линия импульса в подвале */
export const PulseUnderlay: FC<OfferPdfChromeProps> = ({ theme }) => (
    <View fixed style={styles.sheet}>
        <View style={styles.bar}>
            <PulseBar width={A4.width - BAR.x * 2} height={BAR.height} />
        </View>
        <View style={styles.line}>
            <PulseLine theme={theme} />
        </View>
    </View>
);
