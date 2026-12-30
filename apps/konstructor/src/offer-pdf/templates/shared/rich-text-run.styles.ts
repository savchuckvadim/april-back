import { StyleSheet } from '@react-pdf/renderer';
import type { RichTextRun } from './rich-text';
import { sx, type PdfStyle } from './style.util';

/** Цвета разметки письма: акцент стиля и красный */
export interface RichTextColors {
    accent: string;
    danger: string;
}

/** Стиль фрагмента по его тегам: `<color>`, `<bold>`, `<red>` */
export const richTextRunStyle = ({ accent, danger }: RichTextColors) => {
    const styles = StyleSheet.create({
        bold: { fontWeight: 'bold' },
        color: { color: accent, fontWeight: 'bold' },
        red: { color: danger, fontWeight: 'bold' },
    });
    return (run: RichTextRun): PdfStyle[] =>
        sx(
            run.bold && styles.bold,
            run.color && styles.color,
            run.red && styles.red,
        );
};
