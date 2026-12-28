import { Injectable } from '@nestjs/common';
import {
    productTermOf,
    termMonthSum,
    type ProductTerm,
} from '@app/konstructor/document-generate/lib/product-term.util';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import {
    RpaCommentHelper,
    RpaIconEnum,
} from './lib/rpa-comment-helper.service';

@Injectable()
export class TotalSumCommentService {
    getTotalSumComment(dto: InitSupplyDto): string {
        let comment = '';
        const totals = dto.total;
        const total = totals[0];
        if (total && total.price) {
            const totalSum = Number(total.price.sum.toFixed(2));
            const term = productTermOf(
                total.price.quantity,
                dto.contract.prepayment,
                dto.contractType === CONTRACT_LTYPE.LIC,
            );

            const totalSumString = RpaCommentHelper.getBoldString(
                `Всего за ${this.getPeriod(term)}: ${totalSum} руб.`,
            );
            const totalMonthSumString = RpaCommentHelper.getBoldString(
                this.getMonth(totalSum, term),
            );

            const paragrafName = RpaCommentHelper.getHeaderWithIcon(
                RpaIconEnum.TOTAL_SUM,
                'Сумма:',
            );
            const list = [totalSumString, totalMonthSumString];
            comment += `${paragrafName} ${RpaCommentHelper.getList(list)}`;
        }
        return comment;
    }

    /** «5 мес.»; у нескольких лицензий штуки и срок отдельно: «4 шт. на 24 мес.» */
    private getPeriod({ count, months }: ProductTerm): string {
        return count > 1 ? `${count} шт. на ${months} мес.` : `${months} мес.`;
    }

    /**
     * Цена месяца: сумма на весь срок. У лицензии на год это сумма / 12, у
     * договора услуг на 5 месяцев сумма / 5. У нескольких лицензий рядом стоит
     * и месяц одной: «В месяц: 40000 руб., за 1 шт.: 10000 руб.».
     */
    private getMonth(totalSum: number, term: ProductTerm): string {
        const month = `В месяц: ${termMonthSum(totalSum, term)} руб.`;
        return term.count > 1
            ? `${month}, за 1 шт.: ${termMonthSum(totalSum / term.count, term)} руб.`
            : month;
    }
}
