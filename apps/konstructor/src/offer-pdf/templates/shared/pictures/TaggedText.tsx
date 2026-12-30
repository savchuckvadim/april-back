import type { FC } from 'react';
import { Text } from '@react-pdf/renderer';
import { hasPictureRun, plainTextRuns } from '../rich-text';
import type { PdfStyle } from '../style.util';
import { PictureLine } from './PictureLine';

export interface TaggedTextProps {
    text: string;
    style: PdfStyle;
    /** Во сколько раз картинка крупнее кегля; не задано — как в письме */
    pictureScale?: number;
}

const noRunStyle = (): PdfStyle[] => [];

/** Строка без разметки (фраза об акции, обращение); на месте тегов картинки */
export const TaggedText: FC<TaggedTextProps> = ({
    text,
    style,
    pictureScale,
}) => {
    const runs = plainTextRuns(text);
    return hasPictureRun(runs) ? (
        <PictureLine
            runs={runs}
            style={style}
            runStyle={noRunStyle}
            pictureScale={pictureScale}
        />
    ) : (
        <Text style={style}>{text}</Text>
    );
};
