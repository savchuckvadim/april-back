import { OfferComparisonSideDto } from '@app/konstructor/document-generate';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ComplectModeEnum } from '@app/konstructor/modules/inner-deal/type/complect-composition.type';
import { mergeDocumentVariants } from '../multi/lib/variants/merge-document-variants';
import { planOfferRenders } from '../multi/lib/variants/plan-offer-renders';
import {
    resolveDocumentVariants,
    variantFromDto,
} from '../multi/lib/variants/resolve-document-variants';
import { withVariant } from '../multi/lib/variants/with-variant';
import {
    previewComposition,
    previewRequest,
    previewVariant,
} from './offer-word-preview.fixtures';

/**
 * Стороны таблицы сравнения (`complectsComparison`) — «про комплект»: едут
 * вместе с участником, как наполнение наборов для сравнения. Чужое сравнение в
 * документ участника не попадает.
 */
const side = (title: string): OfferComparisonSideDto =>
    Object.assign(new OfferComparisonSideDto(), { title, complect: [] });

const sidesOf = (name: string): OfferComparisonSideDto[] => [
    side(`${name}: слева`),
    side(`${name}: справа`),
];

const variantWith = (title: string): DocumentVariantDto =>
    Object.assign(previewVariant(title, CONTRACT_LTYPE.ABON), {
        complectsComparison: sidesOf(title),
    });

const titles = (
    sides: OfferComparisonSideDto[] | undefined,
): string[] | undefined => sides?.map(item => item.title);

describe('сравнение двух наполнений едет с участником', () => {
    it('withVariant: стороны участника, исходный запрос не меняется', () => {
        const dto = previewRequest({ complectsComparison: sidesOf('Запрос') });
        const variant = variantWith('Юрист');

        const request = withVariant(dto, variant);

        expect(request.complectsComparison).toBe(variant.complectsComparison);
        expect(titles(dto.complectsComparison)).toEqual([
            'Запрос: слева',
            'Запрос: справа',
        ]);
    });

    it('withVariant: у участника сравнения нет — из запроса оно не берётся', () => {
        const request = withVariant(
            previewRequest({ complectsComparison: sidesOf('Запрос') }),
            previewVariant('Юрист', CONTRACT_LTYPE.ABON),
        );

        expect(request).not.toHaveProperty('complectsComparison');
    });

    it('variantFromDto: верхнее поле запроса становится полем участника, без него поле не появляется', () => {
        const dto = previewRequest({ complectsComparison: sidesOf('Запрос') });

        expect(variantFromDto(dto).complectsComparison).toBe(
            dto.complectsComparison,
        );
        expect(variantFromDto(previewRequest({}))).not.toHaveProperty(
            'complectsComparison',
        );
    });

    it('слитый участник печатает сравнение первого', () => {
        const first = variantWith('Юрист');
        const { variant } = mergeDocumentVariants([
            first,
            variantWith('Бухгалтер'),
        ]);

        expect(variant.complectsComparison).toBe(first.complectsComparison);
    });

    it('режим «для сравнения» с одним открытым участником: сравнение доходит до запроса печати', () => {
        const dto = previewRequest({
            variants: [variantWith('Юрист')],
            composition: previewComposition(ComplectModeEnum.COMPARE, {
                showAlternatives: true,
            }),
        });
        const plan = planOfferRenders(dto, resolveDocumentVariants(dto));

        expect(plan.requests).toHaveLength(1);
        expect(titles(plan.requests[0].complectsComparison)).toEqual([
            'Юрист: слева',
            'Юрист: справа',
        ]);
    });
});
