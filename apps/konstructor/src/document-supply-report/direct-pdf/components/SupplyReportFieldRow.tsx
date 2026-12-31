import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import { SplitGate } from '@app/konstructor/offer-pdf/templates/kit/infoblocks/SplitGate';
import { breakLongWord } from '../lib/break-long-word.util';
import type { SupplyReportPdfField } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportFieldRowProps {
    field: SupplyReportPdfField;
    theme: SupplyReportPdfTheme;
    /** Строка стоит в колонке верхнего ряда: место под подпись меньше. */
    narrow?: boolean;
}

/**
 * С какой длины значение можно делить между листами. Короткая строка целиком
 * уходит на следующий лист; неделимую строку выше листа react-pdf обрезает,
 * а в узкой колонке до этой высоты дорастает уже текст в полторы тысячи знаков.
 */
const SPLIT_VALUE_CHARS = 400;

/** Место под начало делимой строки: подпись и три строки значения. */
const SPLIT_PRESENCE = 40;

/**
 * Строка «подпись — значение». Значение выровнено по общей колонке; у строки
 * без подписи (подпись стоит внутри значения) колонка подписей остаётся пустой.
 */
export const SupplyReportFieldRow: FC<SupplyReportFieldRowProps> = ({
    field,
    theme,
    narrow = false,
}) => {
    const styles = supplyReportStyles(theme);
    const long = field.value.length > SPLIT_VALUE_CHARS;

    return (
        <>
            {long ? <SplitGate presence={SPLIT_PRESENCE} /> : null}
            <View style={styles.fieldRow} wrap={long}>
                {field.label === null ? null : (
                    <Text
                        style={
                            narrow ? styles.fieldLabelNarrow : styles.fieldLabel
                        }
                    >
                        {field.label}
                    </Text>
                )}
                <Text
                    style={narrow ? styles.fieldValueNarrow : styles.fieldValue}
                    hyphenationCallback={narrow ? breakLongWord : undefined}
                >
                    {field.value}
                </Text>
            </View>
        </>
    );
};
