import type { OfferPdfTextPictureItemDto } from '../dto/offer-pdf-response.dto';
import { pictureTag } from './picture-tags.util';
import { textPictureImage } from './text-picture-files';
import { TEXT_PICTURES } from './text-pictures';

/** Картинки для окна выбора; картинка без файла в список не попадает: напечатать её нечем */
export const listTextPictures = (): OfferPdfTextPictureItemDto[] =>
    TEXT_PICTURES.flatMap(picture => {
        const image = textPictureImage(picture);
        return image
            ? [
                  {
                      code: picture.code,
                      word: picture.word,
                      tag: pictureTag(picture),
                      image: `data:image/png;base64,${image.data.toString('base64')}`,
                  },
              ]
            : [];
    });
