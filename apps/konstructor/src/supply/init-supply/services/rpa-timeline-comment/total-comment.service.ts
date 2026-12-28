import { Injectable } from '@nestjs/common';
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
            const { period, month, monthLabel } = this.getTerm(
                total.price.quantity,
                dto.contract.prepayment,
                totalSum,
            );

            const totalSumString = RpaCommentHelper.getBoldString(
                `Всего за ${period}: ${totalSum} руб.`,
            );
            const totalMonthSumString = RpaCommentHelper.getBoldString(
                `${monthLabel}: ${month} руб.`,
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

    /**
     * Срок и цена месяца. Цена месяца — сумма на все месяцы: у лицензии на
     * год сумма / 12, у договора услуг на 5 месяцев сумма / 5. Несколько
     * лицензий идут параллельно, поэтому штуки и срок пишутся отдельно, а
     * месяц считается за одну:
     *   Всего за 5 мес.: 122910 руб.          В месяц: 24582 руб.
     *   Всего за 4 шт. на 24 мес.: 960000 руб. В месяц за 1 шт.: 10000 руб.
     */
    private getTerm(
        quantity: number,
        unitMonths: number,
        totalSum: number,
    ): { period: string; month: number; monthLabel: string } {
        const months = quantity * unitMonths;
        const isSeveralTerms = unitMonths > 1 && quantity > 1;
        return {
            period: isSeveralTerms
                ? `${quantity} шт. на ${unitMonths} мес.`
                : `${months} мес.`,
            month: months > 0 ? Number((totalSum / months).toFixed(2)) : 0,
            monthLabel: isSeveralTerms ? 'В месяц за 1 шт.' : 'В месяц',
        };
    }
}
