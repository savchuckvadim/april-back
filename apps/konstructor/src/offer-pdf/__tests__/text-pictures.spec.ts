jest.mock('@react-pdf/renderer', () =>
    jest
        .requireActual<
            typeof import('./helpers/react-pdf.mock')
        >('./helpers/react-pdf.mock')
        .createReactPdfMock(),
);

import { existsSync } from 'fs';
import { join } from 'path';
import { createElement } from 'react';
import { OFFER_PDF_DEFAULT_SETTINGS } from '../model/offer-pdf-settings';
import { listTextPictures } from '../pictures/list-text-pictures.util';
import {
    countPictures,
    pictureTag,
    splitPictures,
} from '../pictures/picture-tags.util';
import {
    resolveTextPicturesDir,
    textPictureImage,
} from '../pictures/text-picture-files';
import { TEXT_PICTURES, type TextPicture } from '../pictures/text-pictures';
import { CLASSIC_THEME } from '../templates/classic/classic.theme';
import { OfferLetter } from '../templates/kit/letter/OfferLetter';
import { estimateLetterHeight } from '../templates/kit/letter/letter-fit.util';
import { PriceTable } from '../templates/kit/price/PriceTable';
import { estimatePriceBlockHeight } from '../templates/kit/price/price-fit.util';
import { createOfferPdfModelFixture } from './fixtures/offer-pdf-model.fixture';
import {
    expandHost,
    flattenHost,
    hostText,
    type HostNode,
} from './helpers/host-tree';

/**
 * Картинки в тексте КП: тег «[подарок]» во фразе об акции, обращении и письме
 * печатается картинкой, остальной текст не меняется.
 */
const picture = (code: string): TextPicture => {
    const found = TEXT_PICTURES.find(item => item.code === code);
    if (!found) throw new Error(`в списке нет картинки «${code}»`);
    return found;
};

const GIFT = picture('gift');
const ROCKET = picture('rocket');

describe('теги картинок', () => {
    it('картинка встаёт на место тега, текст вокруг не меняется', () => {
        expect(splitPictures('До [подарок] и после[ракета]!')).toEqual([
            'До ',
            GIFT,
            ' и после',
            ROCKET,
            '!',
        ]);
    });

    it('регистр и пробелы внутри скобок значения не имеют', () => {
        expect(splitPictures('[ Подарок ]')).toEqual([GIFT]);
    });

    it('незнакомое слово в скобках остаётся текстом', () => {
        const text = 'Условия [1], [см. приложение], [подарки] и []';
        expect(splitPictures(text)).toEqual([text]);
        expect(countPictures(text)).toBe(0);
    });

    it('коды и слова в списке не повторяются', () => {
        const uniq = (values: string[]): number => new Set(values).size;
        expect(uniq(TEXT_PICTURES.map(item => item.code))).toBe(
            TEXT_PICTURES.length,
        );
        expect(uniq(TEXT_PICTURES.map(item => item.word))).toBe(
            TEXT_PICTURES.length,
        );
    });

    it('тег каждой картинки читается обратно', () => {
        for (const item of TEXT_PICTURES) {
            expect(splitPictures(pictureTag(item))).toEqual([item]);
        }
    });
});

describe('файлы картинок', () => {
    it.each(TEXT_PICTURES.map(item => [item.word, item] as const))(
        'у картинки «%s» есть файл PNG',
        (_word, item) => {
            const image = textPictureImage(item);
            expect(image?.format).toBe('png');
            expect(image?.data.subarray(1, 4).toString()).toBe('PNG');
        },
    );

    it('в собранном приложении картинки лежат в каталоге бандла', () => {
        const bundle = join(__dirname, '..', '..');
        const dir = resolveTextPicturesDir(bundle);
        expect(dir).toBe(join(bundle, 'offer-pdf', 'pictures', 'files'));
        expect(existsSync(join(dir ?? '', 'gift.png'))).toBe(true);
    });

    it('каталога нет — null', () => {
        expect(resolveTextPicturesDir(join(__dirname, 'нет'))).toBeNull();
    });

    it('окну выбора уходит тег и та же картинка, что печатается', () => {
        const items = listTextPictures();
        expect(items).toHaveLength(TEXT_PICTURES.length);
        const [first] = items;
        expect(first).toMatchObject({
            code: 'gift',
            word: 'подарок',
            tag: '[подарок]',
        });
        const printed = textPictureImage(GIFT)?.data.toString('base64');
        expect(first.image).toBe(`data:image/png;base64,${printed}`);
    });
});

const letterTree = (appeal: string | null, text: string): HostNode[] =>
    flattenHost(
        expandHost(
            createElement(OfferLetter, {
                model: createOfferPdfModelFixture({ letter: { appeal, text } }),
                theme: CLASSIC_THEME,
            }),
        ),
    );

const phraseTree = (salePhrase: string): HostNode[] =>
    flattenHost(
        expandHost(
            createElement(PriceTable, {
                model: createOfferPdfModelFixture({
                    settings: { ...OFFER_PDF_DEFAULT_SETTINGS, salePhrase },
                }),
                theme: CLASSIC_THEME,
            }),
        ),
    );

const images = (tree: HostNode[]): HostNode[] =>
    tree.filter(node => node.type === 'IMAGE');

const styleOf = (node: HostNode): Record<string, unknown> =>
    Object.assign(
        {},
        ...([node.props.style].flat() as Array<Record<string, unknown>>),
    ) as Record<string, unknown>;

/** Слова строки с картинками: неделимые блоки ряда */
const wordsOf = (tree: HostNode[]): string[] =>
    tree
        .filter(node => node.type === 'VIEW' && node.props.wrap === false)
        .map(node =>
            node.children
                .map(child =>
                    typeof child !== 'string' && child.type === 'IMAGE'
                        ? '🖼'
                        : hostText(child),
                )
                .join(''),
        );

describe('печать картинок', () => {
    it('картинка в письме вдвое крупнее кегля', () => {
        const [image] = images(letterTree(null, '[подарок] Месяц в подарок'));
        const side = CLASSIC_THEME.sizes.lg * 2;
        expect(styleOf(image)).toMatchObject({ width: side, height: side });
        expect(image.props.src).toBe(textPictureImage(GIFT));
    });

    it('строка разложена словами: знак вплотную к картинке от неё не отрывается', () => {
        const tree = letterTree(
            null,
            'Обучение <bold>бес</bold>платно [кубок]!',
        );
        expect(wordsOf(tree)).toEqual(['Обучение', 'бесплатно', '🖼!']);
    });

    it('абзац без картинок печатается обычным текстом, соседний с картинкой — рядом слов', () => {
        const tree = letterTree(null, 'Обычный абзац письма\n[ракета] Быстро');
        const plain = tree.filter(
            node =>
                node.type === 'TEXT' &&
                hostText(node) === 'Обычный абзац письма',
        );
        expect(plain).not.toHaveLength(0);
        expect(wordsOf(tree)).toEqual(['🖼', 'Быстро']);
    });

    it('обращение с картинкой остаётся по центру', () => {
        const tree = letterTree('Уважаемый Иван Петрович! [улыбка]', 'Текст');
        const row = tree.find(
            node => node.type === 'VIEW' && styleOf(node).flexWrap === 'wrap',
        );
        expect(row && styleOf(row).justifyContent).toBe('center');
        expect(images(tree)).toHaveLength(1);
    });

    it('фраза об акции: с тегом — картинка, без тега — та же строка, что раньше', () => {
        const [image] = images(phraseTree('[подарок] Месяц в подарок'));
        const side = Math.round(CLASSIC_THEME.sizes.base * 2.8);
        expect(styleOf(image)).toMatchObject({ width: side, height: side });

        const plain = phraseTree('Месяц в подарок');
        expect(images(plain)).toHaveLength(0);
        expect(
            plain.some(
                node =>
                    node.type === 'TEXT' &&
                    node.children[0] === 'Месяц в подарок',
            ),
        ).toBe(true);
    });
});

describe('высота текста с картинками', () => {
    const letterHeight = (text: string): number =>
        estimateLetterHeight(
            CLASSIC_THEME,
            createOfferPdfModelFixture({ letter: { appeal: null, text } }),
        );

    it('письмо с картинкой выше письма с тем же текстом без неё', () => {
        expect(letterHeight('[подарок] Месяц')).toBeGreaterThan(
            letterHeight('(подарок) Месяц'),
        );
    });

    it('фраза об акции с картинкой занимает больше места', () => {
        const height = (salePhrase: string): number =>
            estimatePriceBlockHeight(CLASSIC_THEME, {
                rows: [],
                withCaption: false,
                withTotals: false,
                salePhrase,
            });
        expect(height('[подарок] Месяц')).toBeGreaterThan(
            height('(подарок) Месяц'),
        );
    });
});
