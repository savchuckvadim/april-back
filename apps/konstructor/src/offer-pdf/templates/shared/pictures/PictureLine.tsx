import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { RichTextRun } from '../rich-text';
import { sx, type PdfStyle } from '../style.util';
import { pictureLineStyles, spaceWidth } from './picture-line.styles';
import { fontSizeOf, pictureSide } from './picture-size.util';
import { splitPictureWords } from './picture-words.util';
import { PictureWordBox } from './PictureWordBox';

export interface PictureLineProps {
    /** Фрагменты абзаца, среди которых есть картинка */
    runs: readonly RichTextRun[];
    /** Стиль абзаца: кегль, цвет, выравнивание, отступы; слова его наследуют */
    style: PdfStyle;
    runStyle: (run: RichTextRun) => PdfStyle[];
    /** Во сколько раз картинка крупнее кегля; не задано — как в письме */
    pictureScale?: number;
}

/**
 * Абзац с картинками. Внутри `<Text>` react-pdf ставит картинку только низом на
 * базовую линию: крупная торчала бы над строкой и задевала предыдущую. Поэтому
 * слова лежат отдельными блоками в переносимом ряду: картинка стоит по центру
 * своей строки и раздвигает только её. Между листами ряд рвётся по словам, как
 * обычный текст.
 */
export const PictureLine: FC<PictureLineProps> = ({
    runs,
    style,
    runStyle,
    pictureScale,
}) => {
    const fontSize = fontSizeOf(style);
    return (
        <View
            style={sx(
                style,
                pictureLineStyles.line,
                style.textAlign === 'center' && pictureLineStyles.centered,
            )}
        >
            {splitPictureWords(runs).map((word, index) => (
                <PictureWordBox
                    key={index}
                    word={word}
                    side={pictureSide(fontSize, pictureScale)}
                    space={word.spaced ? spaceWidth(fontSize) : 0}
                    runStyle={runStyle}
                />
            ))}
        </View>
    );
};
