import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { consaltingFromComplect } from '../lib/contract-consalting.util';

/**
 * ПК/ГЛ договора: «Советы экспертов», которые входят в комплект, идут в
 * спецификацию так же, как платный консалтинг; при двух услугах — старшая.
 */
const block = (code: string, title: string, checked = true) => ({
    code,
    name: title,
    title,
    checked,
    weight: 0,
});
const HOTLINE = block('hotline', 'Горячая Линия');
const SOVEX = block('sovex', 'Советы экспертов. Проверки, налоги, право');
const PREMIUM = block('pkpremium', 'Правовой консалтинг. Премиум');

const nameOf = (
    blocks: ReturnType<typeof block>[],
    rows: { product: { withConsalting: boolean } }[] = [],
): string =>
    consaltingFromComplect(
        [
            {
                groupsName: 'Правовой консалтинг',
                type: INFOBLOCK_GROUP_TYPE.CONSULTING,
                value: blocks,
            },
        ] as unknown as ComplectDto[],
        rows as unknown as ProductRowDto[],
    ).name;

describe('consaltingFromComplect: ПК/ГЛ договора', () => {
    it('одна горячая линия — «Горячая Линия»', () => {
        expect(nameOf([HOTLINE])).toBe('Горячая Линия');
    });

    it('горячую линию даёт и строка с консалтингом, без них поле пустое', () => {
        expect(nameOf([], [{ product: { withConsalting: true } }])).toBe(
            'Горячая Линия',
        );
        expect(nameOf([])).toBe('');
    });

    it('«Советы экспертов» печатаются с горячей линией и без неё', () => {
        expect(nameOf([HOTLINE, SOVEX])).toBe(SOVEX.title);
        expect(nameOf([SOVEX])).toBe(SOVEX.title);
    });

    it('обе услуги: «Премиум» при любом порядке', () => {
        expect(nameOf([HOTLINE, SOVEX, PREMIUM])).toBe(PREMIUM.title);
        expect(nameOf([PREMIUM, SOVEX])).toBe(PREMIUM.title);
    });

    it('снятая услуга не печатается', () => {
        expect(nameOf([HOTLINE, block('sovex', 'x', false)])).toBe(
            'Горячая Линия',
        );
    });
});
