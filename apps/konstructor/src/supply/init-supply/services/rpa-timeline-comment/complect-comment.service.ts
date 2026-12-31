import { Injectable } from '@nestjs/common';
import { ContractSpecificationCodeEnum } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import {
    RpaCommentHelper,
    RpaIconEnum,
    toBbText,
} from './lib/rpa-comment-helper.service';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import { ContractTypeService } from './lib/contract-type.service';

const normalize = (text: string): string =>
    text.replace(/\s+/g, ' ').trim().toLowerCase();

const NAME_CODE: string = ContractSpecificationCodeEnum.COMPLECT_NAME;

/**
 * Комплекты набора: «Офис + Юрист». Спецификация разделяет их пробелом с
 * переводом строки, а перевод строки без пробела бывает внутри одного названия.
 */
const joinNames = (value: unknown): string =>
    toBbText(typeof value === 'string' ? value : '')
        .split(' \n')
        .map(name => name.trim())
        .filter(Boolean)
        .join(' + ');

@Injectable()
export class ComplectCommentService {
    public getComplectComment(dto: InitSupplyDto): string {
        const supplyName = this.getSupplyNameComment(dto);
        const contractTypeName = this.getContractTypeNameComment(dto);

        const contractSpecification = dto.contractSpecificationState;
        const complectName = contractSpecification.items.find(
            item => item.code === NAME_CODE,
        );
        let complectNameValue = joinNames(complectName?.value);

        if (complectNameValue) {
            // оба уже жирные: вторая обёртка дала бы [b][b]…[/b][/b]
            if (supplyName && !this.hasSupplyName(complectNameValue, dto)) {
                complectNameValue = `${complectNameValue}, ${supplyName}`;
            }
            if (contractTypeName) {
                complectNameValue = `${complectNameValue}, ${contractTypeName}`;
            }
            const list = [complectNameValue, this.getRegionComment(dto)];
            return `
            ${RpaCommentHelper.getHeaderWithIcon(RpaIconEnum.COMPLECT, 'Наименование комплекта: ')}
            ${RpaCommentHelper.getList(list)}
            `;
        }
        return '';
    }
    /** Новый фронт пишет поставку в самом названии товара: «Гарант-Мастер Интернет 1 ОД». */
    private hasSupplyName(complectName: string, dto: InitSupplyDto): boolean {
        return normalize(complectName).includes(normalize(dto.supply.name));
    }

    /** Регион клиента: по нему посчитана цена. Без региона строки нет. */
    private getRegionComment(dto: InitSupplyDto): string {
        const region = dto.region?.title?.trim();
        return region ? `Регион: ${region}` : '';
    }

    getSupplyNameComment(dto: InitSupplyDto): string {
        const supplyName = dto.supply?.name;
        return supplyName ? RpaCommentHelper.getBoldString(supplyName) : '';
    }
    getContractTypeNameComment(dto: InitSupplyDto): string {
        const contractTypeName = ContractTypeService.getContractTypeName(dto);
        return contractTypeName
            ? RpaCommentHelper.getBoldString(contractTypeName)
            : '';
    }
}
