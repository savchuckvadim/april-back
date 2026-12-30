import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { RichTextRun } from '../rich-text';
import type { PdfStyle } from '../style.util';
import { pictureLineStyles } from './picture-line.styles';
import type { PictureWord } from './picture-words.util';
import { TextPictureImage } from './TextPictureImage';

export interface PictureWordBoxProps {
    word: PictureWord;
    /** Сторона картинки */
    side: number;
    /** Пробел после слова */
    space: number;
    runStyle: (run: RichTextRun) => PdfStyle[];
}

/** Слово строки с картинками: куски текста и картинка вплотную друг к другу */
export const PictureWordBox: FC<PictureWordBoxProps> = ({
    word,
    side,
    space,
    runStyle,
}) => (
    <View wrap={false} style={[pictureLineStyles.word, { marginRight: space }]}>
        {word.pieces.map((piece, index) =>
            piece.picture ? (
                <TextPictureImage
                    key={index}
                    picture={piece.picture}
                    side={side}
                />
            ) : (
                <Text key={index} style={runStyle(piece)}>
                    {piece.text}
                </Text>
            ),
        )}
    </View>
);
