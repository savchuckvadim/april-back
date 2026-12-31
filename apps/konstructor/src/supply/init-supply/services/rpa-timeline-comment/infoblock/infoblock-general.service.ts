import {
    ContractSpecificationCodeEnum,
    ContractSpecificationDto,
} from '@app/konstructor/document-generate/dto/specification/specification.dto';
import {
    readErPackets,
    specificationLines,
    type ErCatalogPacket,
} from '@app/konstructor/document-generate/lib/specification-er.util';
import { Injectable } from '@nestjs/common';
import {
    RpaCommentHelper,
    RpaIconEnum,
} from '../lib/rpa-comment-helper.service';
@Injectable()
export class InfoblockGeneralService {
    getInfoblockGeneralComment(
        contractSpecification: ContractSpecificationDto,
        /** Пакеты ЭР каталога: по ним раскрывается состав пакета заявки. */
        erCatalog: readonly ErCatalogPacket[],
    ): string {
        const { items } = contractSpecification;
        const { packets, separateErs } = readErPackets(items, erCatalog);
        const list = [
            ...specificationLines(items, ContractSpecificationCodeEnum.IBLOCKS),
            ...specificationLines(items, ContractSpecificationCodeEnum.IERS),
            ...separateErs,
        ];

        let comment = '';
        if (list.length || packets.length) {
            comment = `
            ${RpaCommentHelper.getHeaderWithIcon(RpaIconEnum.INFOBLOCK, 'Информационные блоки: ')}
            ${RpaCommentHelper.getList(list)}
            `;
        }
        if (packets.length) {
            // пакеты — пунктами того же раздела, со своей строки
            comment += `\n${RpaCommentHelper.getGroupedList(
                packets.map(packet => ({
                    head: packet.name,
                    items: packet.ers,
                })),
            )}\n`;
        }
        const freeBlocksComment = this.getFreeBlocksComment(
            contractSpecification,
        );
        if (freeBlocksComment) {
            comment += freeBlocksComment;
        }
        return comment;
    }

    private getFreeBlocksComment(
        contractSpecification: ContractSpecificationDto,
    ): string {
        const list = specificationLines(
            contractSpecification.items,
            ContractSpecificationCodeEnum.IFREE,
        );
        if (!list.length) return '';
        return `
            ${RpaCommentHelper.getHeaderWithIcon(RpaIconEnum.INFOBLOCK, 'Бесплатные блоки: ')}
            ${RpaCommentHelper.getList(list)}
            `;
    }
}
