import { Injectable } from '@nestjs/common';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { SaleGoods } from '@app/konstructor/document-generate/lib/sale-set.util';
import { roundMoney } from '@app/konstructor/document-generate/lib/money.util';
import { ComplectModeEnum } from '../../../../modules/inner-deal/type/complect-composition.type';
import type { SupplySet } from '../../lib/supply-set';
import {
    RpaCommentHelper,
    RpaIconEnum,
    toBbText,
} from './lib/rpa-comment-helper.service';
import { ContractTypeService } from './lib/contract-type.service';
import { saleSumOf, sumText } from './lib/sale-sum';

/** Сколько договоров у вариантов, проданных вместе. */
const CONTRACTS_TEXT: Partial<Record<ComplectModeEnum, string>> = {
    [ComplectModeEnum.SINGLE_CONTRACT]: 'Один договор на все варианты',
    [ComplectModeEnum.MULTI_CONTRACT]: 'У каждого варианта свой договор',
};

const normalize = (text: string): string =>
    text.replace(/\s+/g, ' ').trim().toLowerCase();

/** Поставка есть только у строк Гаранта; уже названная в имени не повторяется. */
const supplyOf = (row: ProductRowDto): string => {
    if (row.productType !== ProductTypeEnum.garant) return '';
    const supply = (row.currentSupply?.name || row.supply?.name || '').trim();
    return normalize(row.name).includes(normalize(supply)) ? '' : supply;
};

/** «12 мес.: 120 000 руб.»; у свёрнутого набора сумм нет, цена у него одна. */
const priceOf = (row: ProductRowDto, isCollapsed: boolean): string => {
    if (!row.price) return '';
    const quantity = [row.price.quantity, row.price.measure?.name]
        .filter(Boolean)
        .join(' ');
    return isCollapsed
        ? quantity
        : `${quantity}: ${sumText(roundMoney(Number(row.price.sum)))}`;
};

/** Состав продажи: товары набора и список вариантов заявки. */
@Injectable()
export class GoodsCommentService {
    /**
     * Товары набора с поставкой, количеством и суммой. Товар один: раздела
     * нет, он уже назван в «Наименовании комплекта».
     */
    getGoodsComment(goods: SaleGoods): string {
        if (goods.rows.length < 2) return '';
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.COMPLECT,
            'Товары: ',
        );
        return `${header}${RpaCommentHelper.getList(this.lines(goods))}\n`;
    }

    /** Варианты заявки: договор, сумма и товары каждого. */
    getSetsComment(
        sets: readonly SupplySet[],
        mode: ComplectModeEnum | undefined,
    ): string {
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.COMPLECT,
            `Варианты в заявке (${sets.length}): `,
        );
        const list = RpaCommentHelper.getGroupedList(
            sets.map(set => ({
                head: this.setTitle(set),
                items: this.lines(set.goods),
            })),
        );
        const contracts = mode ? CONTRACTS_TEXT[mode] : undefined;
        return [
            `${header}${list}\n`,
            contracts
                ? `${RpaCommentHelper.getHeaderWithIcon(RpaIconEnum.CONTRACT, 'Договор: ')}${RpaCommentHelper.getList([contracts])}\n`
                : '',
        ].join('');
    }

    private setTitle({ title, dto }: SupplySet): string {
        const contract = ContractTypeService.getContractTypeName(dto);
        const sum = saleSumOf(dto);
        const name = `${toBbText(title)}, ${contract}`;
        return sum ? `${name}: ${sumText(sum.total)}` : name;
    }

    private lines({ rows, isCollapsed }: SaleGoods): string[] {
        return rows.map(row =>
            [toBbText(row.name), supplyOf(row), priceOf(row, isCollapsed)]
                .map(part => part.trim())
                .filter(Boolean)
                .join(', '),
        );
    }
}
