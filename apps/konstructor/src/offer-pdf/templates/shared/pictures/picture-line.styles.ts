import { StyleSheet } from '@react-pdf/renderer';

/** Ширина пробела в долях кегля: PT Sans и Montserrat */
const SPACE = 0.265;

/** Пробел между словами строки с картинками: в ней слова лежат отдельными блоками */
export const spaceWidth = (fontSize: number): number => fontSize * SPACE;

export const pictureLineStyles = StyleSheet.create({
    /** Слова переносятся как текст, картинка стоит по центру своей строки */
    line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
    centered: { justifyContent: 'center' },
    word: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
});
