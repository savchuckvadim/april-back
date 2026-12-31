import { InitSupplyDto } from '../../dto/init-supply.dto';
import { Injectable } from '@nestjs/common';
import { ErPacketCatalogService } from '@app/konstructor/document-generate/infoblocks/er-packet-catalog.service';
import type { ErCatalogPacket } from '@app/konstructor/document-generate/lib/specification-er.util';
import {
    initSupplyForVariant,
    regionForVariant,
} from '../../lib/init-supply-variants';
import { ArmCommentService } from './arm-comment.service';
import { ProviderCommentService } from './provider-comment.service';
import { RqCommentService } from './rq-comment.service';
import { ComplectCommentService } from './complect-comment.service';
import { InfoblockConsaltingService } from './infoblock/infoblock-consalting.service';
import { InfoblocksCommentService } from './infoblocks-comment.service';
import { ContractCommentService } from './contract-comment.service';
import { TotalSumCommentService } from './total-comment.service';
import { RpaCommentHelper } from './lib/rpa-comment-helper.service';

@Injectable()
export class InitSupplyTimelineCommentService {
    constructor(
        private readonly armCommentService: ArmCommentService,
        private readonly providerCommentService: ProviderCommentService,
        private readonly rqCommentService: RqCommentService,
        private readonly infoblockConsaltingService: InfoblockConsaltingService,
        private readonly complectCommentService: ComplectCommentService,
        private readonly infoblocksCommentService: InfoblocksCommentService,
        private readonly contractCommentService: ContractCommentService,
        private readonly totalSumCommentService: TotalSumCommentService,
        private readonly erPacketCatalog: ErPacketCatalogService,
    ) {}

    private async getTimelineComment(
        dto: InitSupplyDto,
        erCatalog: readonly ErCatalogPacket[],
    ): Promise<string> {
        let timelineComment = '';
        const armComment = this.armCommentService.getArmString(
            dto.clientArmId,
            dto.complectArmIds,
        );

        if (armComment) {
            timelineComment += armComment;
        }
        const providerComment =
            await this.providerCommentService.getProviderComment(dto);
        if (providerComment) {
            timelineComment += providerComment;
        }
        const rqComment = this.rqCommentService.getRqComment(dto);
        if (rqComment) {
            timelineComment += rqComment;
        }
        /*
        COMPLECT
        */
        const complectComment =
            this.complectCommentService.getComplectComment(dto);
        if (complectComment) {
            timelineComment += complectComment;
        }
        /*
        CONSULTING
        */
        const infoblockConsaltingComment =
            this.infoblockConsaltingService.getInfoblockConsaltingComment(
                dto.contractSpecificationState,
            );
        if (infoblockConsaltingComment) {
            timelineComment += infoblockConsaltingComment;
        }

        /*
        INFOBLOCKS
        */
        const infoblocksComment =
            this.infoblocksCommentService.getInfoblocksComment(dto, erCatalog);
        if (infoblocksComment) {
            timelineComment += infoblocksComment;
        }

        /*
        CONTRACT
        */
        const contractComment =
            this.contractCommentService.getContractComment(dto);
        if (contractComment) {
            timelineComment += contractComment;
        }
        /*
        TOTAL SUM
        */
        const totalSumComment =
            this.totalSumCommentService.getTotalSumComment(dto);
        if (totalSumComment) {
            timelineComment += totalSumComment;
        }

        return RpaCommentHelper.toTimelineText(timelineComment);
    }

    /**
     * Записи таймлайна заявки. Участников несколько — на каждого своя
     * страница со своим комплектом, ОД, типом договора и итогом: сотрудник
     * сервиса должен видеть наборы по отдельности. Один участник или его нет —
     * одна страница, как раньше.
     */
    public async getTimelineEntries(
        dto: InitSupplyDto,
        flowTitle: string,
    ): Promise<{ title: string; description: string }[]> {
        const variants = dto.variants ?? [];
        // каталог один на все страницы: состав пакетов ЭР в заявке не приходит
        const erCatalog = await this.erPacketCatalog.getPackets();
        if (variants.length < 2) {
            return [
                {
                    title: flowTitle,
                    description: await this.getTimelineComment(
                        variants[0]
                            ? initSupplyForVariant(dto, variants[0])
                            : dto,
                        erCatalog,
                    ),
                },
            ];
        }

        const entries: { title: string; description: string }[] = [];
        for (const [index, variant] of variants.entries()) {
            const title = variant.title || `Набор ${index + 1}`;
            entries.push({
                title: `${flowTitle}: ${title}`,
                description: await this.getTimelineComment(
                    {
                        ...initSupplyForVariant(dto, variant),
                        region: regionForVariant(dto.region, variant),
                    },
                    erCatalog,
                ),
            });
        }
        return entries;
    }
}
