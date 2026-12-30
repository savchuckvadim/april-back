import type { FC } from 'react';
import { StyleSheet, View } from '@react-pdf/renderer';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import { ConstellationNet } from './ConstellationNet';

const styles = StyleSheet.create({
    sheet: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: A4.width,
        height: A4.height,
    },
});

/** Подложка листов «Созвездия»: сеть узлов в углу, под текст не заходит */
export const ConstellationUnderlay: FC = () => (
    <View fixed style={styles.sheet}>
        <ConstellationNet />
    </View>
);
