import { SupplyTextService } from '@lib/garant';
import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ContractSpecificationFormService } from '../services/contract-specification-form.service';

/**
 * ПК/ГЛ договора: включённые «Советы экспертов» попадают в спецификацию так
 * же, как платный консалтинг; при двух услугах побеждает старшая.
 */
type Consalting = { name: string };
const block = (code: string, title: string, checked = true) => ({
    code,
    name: title,
    title,
    checked,
    weight: 0,
});
const group = (...value: ReturnType<typeof block>[]): ComplectDto[] =>
    [
        {
            groupsName: 'Правовой консалтинг',
            type: INFOBLOCK_GROUP_TYPE.CONSULTING,
            value,
        },
    ] as unknown as ComplectDto[];

const HOTLINE = block('hotline', 'Горячая Линия');
const SOVEX = block('sovex', 'Советы экспертов. Проверки, налоги, право');
const PREMIUM = block('pkpremium', 'Правовой консалтинг. Премиум');

describe('ContractSpecificationFormService: консалтинг комплекта', () => {
    const service = new ContractSpecificationFormService(
        {} as SupplyTextService,
    );
    const consalting = (complect: ComplectDto[]): Consalting =>
        (
            service as unknown as {
                consaltingFromComplect: (
                    c: ComplectDto[],
                    rows: unknown[],
                ) => Consalting;
            }
        ).consaltingFromComplect(complect, []);

    it('горячая линия без платного → «Горячая Линия»', () => {
        expect(consalting(group(HOTLINE)).name).toBe('Горячая Линия');
    });

    it('включённый sovex вместе с горячей линией → «Советы экспертов»', () => {
        expect(consalting(group(HOTLINE, SOVEX)).name).toBe(SOVEX.title);
    });

    it('sovex без горячей линии тоже печатается', () => {
        expect(consalting(group(SOVEX)).name).toBe(SOVEX.title);
    });

    it('sovex и pkpremium рядом → Премиум, в любом порядке', () => {
        expect(consalting(group(HOTLINE, SOVEX, PREMIUM)).name).toBe(
            PREMIUM.title,
        );
        expect(consalting(group(PREMIUM, SOVEX)).name).toBe(PREMIUM.title);
    });

    it('снятый sovex не печатается', () => {
        expect(
            consalting(group(HOTLINE, block('sovex', 'x', false))).name,
        ).toBe('Горячая Линия');
    });
});
