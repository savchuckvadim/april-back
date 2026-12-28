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
    const linesOf = (quantity: number, unitMonths: number, sum: number) =>
        textOf(
            service.getTotalSumComment({
                contract: { prepayment: unitMonths },
                total: [{ price: { quantity, sum } }],
            } as unknown as InitSupplyDto),
        ).split('\n');

    it.each([
        ['услуги на 5 месяцев', 5, 1, 122910, '5 мес.', '24582'],
        ['лицензия на год', 1, 12, 272788.99, '12 мес.', '22732.42'],
        ['абонемент на полгода', 1, 6, 60000, '6 мес.', '10000'],
    ])(
        '%s: месяц — сумма на все месяцы срока',
        (_title, quantity, unitMonths, sum, period, month) => {
            expect(linesOf(quantity, unitMonths, sum)).toEqual([
                expect.stringContaining('Сумма:'),
                `• [b]Всего за ${period}: ${sum} руб.[/b]`,
                `• [b]В месяц: ${month} руб.[/b]`,
            ]);
        },
    );

    it('четыре лицензии на два года: штуки и срок отдельно, месяц за одну', () => {
        expect(linesOf(4, 24, 16076585.28)).toEqual([
            expect.stringContaining('Сумма:'),
            '• [b]Всего за 4 шт. на 24 мес.: 16076585.28 руб.[/b]',
            '• [b]В месяц за 1 шт.: 167464.43 руб.[/b]',
        ]);
    });

    it('нулевое количество не даёт «не число»', () => {
        expect(linesOf(0, 12, 0).join()).toContain('В месяц: 0 руб.');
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
