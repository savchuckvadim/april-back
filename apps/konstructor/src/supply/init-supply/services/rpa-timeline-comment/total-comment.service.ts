import { Injectable } from '@nestjs/common';
import { roundMoney } from '@app/konstructor/document-generate/lib/money.util';
import {
    termMonthSum,
    type ProductTerm,
} from '@app/konstructor/document-generate/lib/product-term.util';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import {
    RpaCommentHelper,
    RpaIconEnum,
} from './lib/rpa-comment-helper.service';
import { saleSumOf, sumText, type SaleSum } from './lib/sale-sum';

@Injectable()
export class TotalSumCommentService {
    getTotalSumComment(dto: InitSupplyDto): string {
        const sum = saleSumOf(dto);
        return sum
            ? this.section('Сумма:', [
                  `Всего за ${this.getPeriod(sum.term)}: ${sumText(sum.total)}`,
                  this.getMonth(sum),
              ])
            : '';
    }

    /**
     * Общая сумма вариантов заявки. Сроки у вариантов могут отличаться: срок
     * печатается, когда он у всех один, а месяц складывается из месяцев. Число
     * лицензий у каждого варианта своё и стоит в его записи.
     */
    getSaleSumComment(dtos: readonly InitSupplyDto[]): string {
        const sums = dtos
            .map(saleSumOf)
            .filter((sum): sum is SaleSum => sum !== null);
        if (!sums.length) return '';
        const terms = new Set(sums.map(({ term }) => term.months));
        const period = terms.size === 1 ? ` за ${[...terms][0]} мес.` : '';
        const add = (key: 'total' | 'month'): number =>
            roundMoney(sums.reduce((acc, sum) => acc + sum[key], 0));
        return this.section('Сумма по всем вариантам:', [
            `Всего${period}: ${sumText(add('total'))}`,
            `В месяц: ${sumText(add('month'))}`,
        ]);
    }

    private section(title: string, lines: string[]): string {
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.TOTAL_SUM,
            title,
        );
        const list = RpaCommentHelper.getList(
            lines.map(line => RpaCommentHelper.getBoldString(line)),
        );
        return `${header} ${list}`;
    }

    /** «5 мес.»; у нескольких лицензий штуки и срок отдельно: «4 шт. на 24 мес.» */
    private getPeriod({ count, months }: ProductTerm): string {
        return count > 1 ? `${count} шт. на ${months} мес.` : `${months} мес.`;
    }

    /**
     * Цена месяца: сумма на весь срок. У лицензии на год это сумма / 12, у
     * договора услуг на 5 месяцев сумма / 5. У нескольких лицензий рядом стоит
     * и месяц одной: «В месяц: 40 000 руб., за 1 шт.: 10 000 руб.».
     */
    private getMonth({ total, month, term }: SaleSum): string {
        const text = `В месяц: ${sumText(month)}`;
        return term.count > 1
            ? `${text}, за 1 шт.: ${sumText(termMonthSum(total / term.count, term))}`
            : text;
    }
}
