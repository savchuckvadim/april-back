import { StyleSheet } from '@react-pdf/renderer';
import { absentColor } from '../../theme/theme-colors.util';
import { themedStyles } from '../../theme/themed-styles';
import {
    COMPLECT_TITLE_LINE_HEIGHT,
    complectTitleSize,
    GRID,
} from '../infoblocks.layout';
import { rowFrameOf } from '../row-frame.util';

/** Черта акцента под шапкой таблицы: отделяет названия комплектов от разделов */
const HEAD_LINE = 1.5;

export const comparisonStyles = themedStyles(theme => {
    const { colors, sizes } = theme;
    return StyleSheet.create({
        table: { marginTop: 6 },
        row: { flexDirection: 'row', ...rowFrameOf(theme) },
        /** Шапка и заголовки разделов — на подложке стиля */
        shaded: { backgroundColor: colors.shade },
        headLine: {
            borderBottomWidth: HEAD_LINE,
            borderBottomColor: colors.accent,
        },
        cell: {
            width: '50%',
            paddingVertical: 3,
            paddingHorizontal: 5,
            borderRightWidth: GRID,
            borderRightColor: colors.tableBorder,
        },
        cellLast: { borderRightWidth: 0 },
        cellHead: { paddingVertical: 5 },
        /** Блока на этой стороне нет */
        cellAbsent: { backgroundColor: absentColor(theme) },
        /** Заголовок раздела — ячейка на всю ширину */
        cellSection: {
            flexGrow: 1,
            paddingVertical: 3,
            paddingHorizontal: 5,
        },
        complectTitle: {
            fontSize: complectTitleSize(sizes.lg),
            fontWeight: 'bold',
            color: colors.accent,
            lineHeight: COMPLECT_TITLE_LINE_HEIGHT,
        },
        supplyName: {
            fontSize: sizes.sm,
            fontWeight: 'normal',
            color: colors.muted,
        },
        sectionTitle: {
            fontSize: sizes.sm,
            fontWeight: 'bold',
            color: colors.accent,
        },
        name: { fontSize: sizes.sm },
        sum: { fontSize: sizes.base, fontWeight: 'bold' },
        term: { fontSize: sizes.sm, fontWeight: 'normal', color: colors.muted },
    });
});
