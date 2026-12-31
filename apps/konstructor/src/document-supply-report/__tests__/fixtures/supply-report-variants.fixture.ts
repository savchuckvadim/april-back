import {
    generalSetsOf,
    JURIST,
    LEGAL_TECH,
    OFFICE,
    variantOf,
    type GarantContent,
} from '../../../contract/generate/__tests__/fixtures/contract-request.fixture';
import type { DocumentVariantDto } from '../../../document-generate/dto/document-variant/document-variant.dto';
import { CONTRACT_LTYPE } from '../../../document-generate/type/contract.type';

/** Вариант отчёта: строки построчно, разделы только у набора из нескольких комплектов. */
export const reportVariantOf = (
    title: string,
    contents: GarantContent[],
    over: Parameters<typeof variantOf>[2] & { show?: boolean } = {},
): DocumentVariantDto => {
    const { show, ...rest } = over;
    const variant = variantOf(title, contents, {
        withSections: contents.length > 1,
        ...rest,
    });
    return { ...variant, sets: generalSetsOf(variant.rows, show) };
};

/** Набор из двух комплектов: у каждого своё наполнение и своя поставка. */
export const TWO_COMPLECTS = reportVariantOf('Офис и юрист', [OFFICE, JURIST]);

/** Договор лицензии рядом с договором услуг: у вариантов свои договор и срок. */
export const LICENCE_VARIANT: DocumentVariantDto = (() => {
    const variant = reportVariantOf('Лицензия', [LEGAL_TECH], { months: 6 });
    return {
        ...variant,
        contractType: CONTRACT_LTYPE.ABON,
        contract: {
            ...variant.contract,
            aprilName: 'Абонентский договор',
        },
    };
})();
