import {
    RpaCommentHelper,
    RpaIconEnum,
} from './lib/rpa-comment-helper.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class ArmCommentService {
    /**
     * Рег. лист и АРМ id комплекта: печатается то, что заполнено. Новый фронт
     * рег. лист не присылает, и раздел из-за этого пропадал целиком.
     */
    public getArmString(clientArmId: string, complectArmIds: string[]): string {
        const armIds = (complectArmIds ?? [])
            .map(armId => armId.trim())
            .filter(Boolean)
            .join(' ');
        const list = [
            { head: 'Рег. лист: ', value: clientArmId?.trim() },
            { head: 'Арм ID: ', value: armIds },
        ].filter(item => item.value);
        if (!list.length) return '';

        return `
            ${RpaCommentHelper.getHeaderWithIcon(RpaIconEnum.ARM, 'АРМ: ')}
            ${RpaCommentHelper.getListWithBold(list)}
            `;
    }
}
