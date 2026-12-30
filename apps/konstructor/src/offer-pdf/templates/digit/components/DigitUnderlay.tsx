import type { FC } from 'react';
import { StyleSheet, View } from '@react-pdf/renderer';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import { DigitFrame } from './DigitFrame';
import { DigitSheetTrace } from './DigitSheetTrace';

const styles = StyleSheet.create({
    sheet: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: A4.width,
        height: A4.height,
    },
});

/** Подложка каждого листа «Цифры»: рамка принта с дорожкой вместо черты подвала */
export const DigitUnderlay: FC = () => (
    <View fixed style={styles.sheet}>
        <DigitFrame>
            <DigitSheetTrace />
        </DigitFrame>
    </View>
);
