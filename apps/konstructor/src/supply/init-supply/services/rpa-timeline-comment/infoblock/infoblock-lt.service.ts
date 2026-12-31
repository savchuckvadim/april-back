import { Injectable } from '@nestjs/common';
import { InitSupplyDto } from '../../../dto/init-supply.dto';
import { ContractSpecificationCodeEnum } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { readLtPaidPackets } from '@app/konstructor/document-generate/lib/specification-lt.util';
import {
    RpaCommentHelper,
    RpaIconEnum,
} from '../lib/rpa-comment-helper.service';

const servicesOf = (value: unknown): string[] =>
    (typeof value === 'string' ? value : '')
        .split('\n')
        .map(item => item.trim())
        .filter(Boolean);

/**
 * Legal Tech в комментарии заявки: бесплатная часть комплекта и каждый
 * платный пакет отдельной строкой со своим составом.
 */
@Injectable()
export class InfoblockLtService {
    getLtComment(dto: InitSupplyDto): string {
        return this.getFreeLt(dto) + this.getPaidLt(dto);
    }

    /** Сервисы одним списком, когда платные от бесплатных не отделены. */
    getServicesComment(services: readonly string[]): string {
        if (!services.length) return '';
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.INFOBLOCK,
            'LegalTech: ',
        );
        return `${header}${RpaCommentHelper.getList([...services])}\n`;
    }

    private getFreeLt(dto: InitSupplyDto): string {
        const valueOf = (code: string): unknown =>
            dto.contractSpecificationState.items.find(
                item => item.code === code,
            )?.value;
        const packet = valueOf(ContractSpecificationCodeEnum.LT_FREE);
        const name = typeof packet === 'string' ? packet.trim() : '';
        if (!name) return '';
        const services = servicesOf(
            valueOf(ContractSpecificationCodeEnum.LT_FREE_SERVICES),
        );
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.INFOBLOCK,
            'Бесплатный LegalTech: ',
        );
        const list = RpaCommentHelper.getGroupedList([
            { head: name, items: services },
        ]);
        return `${header}${list}\n`;
    }

    private getPaidLt(dto: InitSupplyDto): string {
        const packets = readLtPaidPackets(dto.contractSpecificationState.items);
        if (!packets.length) return '';
        const header = RpaCommentHelper.getHeaderWithIcon(
            RpaIconEnum.INFOBLOCK,
            'Платный LegalTech: ',
        );
        const list = RpaCommentHelper.getGroupedList(
            packets.map(packet => ({
                head: packet.name,
                items: packet.services,
            })),
        );
        return `${header}${list}\n`;
    }
}
