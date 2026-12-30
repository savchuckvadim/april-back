import type { FC } from 'react';
import { Image } from '@react-pdf/renderer';
import { textPictureImage } from '../../../pictures/text-picture-files';
import type { TextPicture } from '../../../pictures/text-pictures';
import { PICTURE_GAP } from './picture-size.util';

export interface TextPictureImageProps {
    picture: TextPicture;
    /** Сторона в пунктах */
    side: number;
}

/** Картинка текста; файла нет — на её месте пусто */
export const TextPictureImage: FC<TextPictureImageProps> = ({
    picture,
    side,
}) => {
    const image = textPictureImage(picture);
    return image ? (
        <Image
            src={image}
            style={{ width: side, height: side, marginVertical: PICTURE_GAP }}
        />
    ) : null;
};
