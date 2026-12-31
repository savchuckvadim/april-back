import { ContractSpecificationCodeEnum } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { InitSupplyDto } from '../dto/init-supply.dto';
import { ArmCommentService } from '../services/rpa-timeline-comment/arm-comment.service';
import { ComplectCommentService } from '../services/rpa-timeline-comment/complect-comment.service';
import { RpaCommentHelper } from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';
import { TotalSumCommentService } from '../services/rpa-timeline-comment/total-comment.service';

const textOf = (comment: string) => RpaCommentHelper.toTimelineText(comment);

describe('комментарий заявки: сумма', () => {
    const service = new TotalSumCommentService();
    const { SERVICE, LIC, ABON } = CONTRACT_LTYPE;
    const linesOf = (
        contractType: CONTRACT_LTYPE,
        quantity: number,
        unitMonths: number,
        sum: number,
    ) =>
        textOf(
            service.getTotalSumComment({
                contractType,
                contract: { prepayment: unitMonths },
                total: [{ price: { quantity, sum } }],
            } as unknown as InitSupplyDto),
        ).split('\n');

    it.each([
        ['услуги на 5 месяцев', SERVICE, 5, 1, 122910, 5, '122 910', '24 582'],
        [
            'лицензия на год',
            LIC,
            1,
            12,
            272788.99,
            12,
            '272 788,99',
            '22 732,42',
        ],
        ['абонемент на полгода', ABON, 1, 6, 60000, 6, '60 000', '10 000'],
        [
            'два абонемента на полгода',
            ABON,
            2,
            6,
            120000,
            12,
            '120 000',
            '10 000',
        ],
    ])(
        '%s: месяц — сумма на все месяцы срока',
        (_title, type, quantity, unitMonths, sum, months, total, month) => {
            expect(linesOf(type, quantity, unitMonths, sum)).toEqual([
                expect.stringContaining('Сумма:'),
                `• [b]Всего за ${months} мес.: ${total} руб.[/b]`,
                `• [b]В месяц: ${month} руб.[/b]`,
            ]);
        },
    );

    it('четыре лицензии на два года: штуки и срок отдельно, месяц за все и за одну', () => {
        expect(linesOf(LIC, 4, 24, 16076585.28)).toEqual([
            expect.stringContaining('Сумма:'),
            '• [b]Всего за 4 шт. на 24 мес.: 16 076 585,28 руб.[/b]',
            '• [b]В месяц: 669 857,72 руб., за 1 шт.: 167 464,43 руб.[/b]',
        ]);
    });

    it('нулевое количество не даёт «не число»', () => {
        expect(linesOf(LIC, 0, 12, 0).join()).toContain('В месяц: 0 руб.');
    });
});

describe('комментарий заявки: комплект', () => {
    const service = new ComplectCommentService();
    const linesOf = (name: string, extra: Partial<InitSupplyDto> = {}) =>
        textOf(
            service.getComplectComment({
                contractType: CONTRACT_LTYPE.SERVICE,
                supply: { name: 'Интернет 1 ОД' },
                region: { title: 'Ставропольский край' },
                contractSpecificationState: {
                    items: [
                        {
                            code: ContractSpecificationCodeEnum.COMPLECT_NAME,
                            value: name,
                        },
                    ],
                },
                ...extra,
            } as unknown as InitSupplyDto),
        ).split('\n');

    it('поставка уже в названии товара — второй раз её нет', () => {
        expect(linesOf('Гарант-Мастер  Интернет 1 ОД \n')).toEqual([
            expect.stringContaining('Наименование комплекта:'),
            '• Гарант-Мастер  Интернет 1 ОД, [b]Договор Услуг[/b]',
            '• Регион: Ставропольский край',
        ]);
    });

    it('в названии поставки нет — она дописывается, как раньше', () => {
        expect(linesOf('Гарант-Профессионал \n')[1]).toBe(
            '• Гарант-Профессионал, [b]Интернет 1 ОД[/b], [b]Договор Услуг[/b]',
        );
    });

    it('без региона строки про него нет', () => {
        const region = { title: '' } as InitSupplyDto['region'];
        expect(linesOf('Гарант-Профессионал', { region })).toHaveLength(2);
        expect(
            linesOf('Гарант-Профессионал', { region: undefined }),
        ).toHaveLength(2);
    });
});

describe('комментарий заявки: АРМ', () => {
    const service = new ArmCommentService();
    const linesOf = (clientArmId: string, complectArmIds: string[]) =>
        textOf(service.getArmString(clientArmId, complectArmIds)).split('\n');

    it('рег. лист и АРМ id комплекта', () => {
        expect(linesOf('61-40762-0000746', ['101', '102'])).toEqual([
            expect.stringContaining('АРМ:'),
            '• [b]Рег. лист:[/b] 61-40762-0000746',
            '• [b]Арм ID:[/b] 101 102',
        ]);
    });

    it('рег. листа нет — АРМ id всё равно печатаются', () => {
        expect(linesOf('', ['101', ''])).toEqual([
            expect.stringContaining('АРМ:'),
            '• [b]Арм ID:[/b] 101',
        ]);
    });

    it('ничего не заполнено — раздела нет', () => {
        expect(service.getArmString('', ['', ' '])).toBe('');
    });
});
