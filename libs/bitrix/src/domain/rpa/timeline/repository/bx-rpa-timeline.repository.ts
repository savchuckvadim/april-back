import {
    BitrixBaseApi,
    EBxMethod,
    EBxNamespace,
    EBXEntity,
} from 'src/modules/bitrix/core';
import type { BitrixCallOptions } from 'src/modules/bitrix/core/base/call-api.service';
import type {
    IBxRpaCommentAddRequest,
    IBxRpaCommentUpdateRequest,
    IBxRpaTimelineListRequest,
} from '../interface/bx-rpa-timeline.interface';

export class BxRpaTimelineRepository {
    constructor(private readonly bxApi: BitrixBaseApi) {}

    /** Одна страница ленты элемента: до 50 записей, новые первыми. */
    async listForItem(data: IBxRpaTimelineListRequest) {
        return await this.bxApi.callType(
            EBxNamespace.RPA,
            EBXEntity.TIMELINE,
            EBxMethod.LIST_FOR_ITEM,
            data,
        );
    }

    async addComment(
        data: IBxRpaCommentAddRequest,
        options?: BitrixCallOptions,
    ) {
        return options
            ? await this.bxApi.callType(
                  EBxNamespace.RPA,
                  EBXEntity.COMMENT,
                  EBxMethod.ADD,
                  data,
                  options,
              )
            : await this.bxApi.callType(
                  EBxNamespace.RPA,
                  EBXEntity.COMMENT,
                  EBxMethod.ADD,
                  data,
              );
    }

    async updateComment(data: IBxRpaCommentUpdateRequest) {
        return await this.bxApi.callType(
            EBxNamespace.RPA,
            EBXEntity.COMMENT,
            EBxMethod.UPDATE,
            data,
        );
    }

    async deleteComment(id: number, options?: BitrixCallOptions) {
        return options
            ? await this.bxApi.callType(
                  EBxNamespace.RPA,
                  EBXEntity.COMMENT,
                  EBxMethod.DELETE,
                  { id },
                  options,
              )
            : await this.bxApi.callType(
                  EBxNamespace.RPA,
                  EBXEntity.COMMENT,
                  EBxMethod.DELETE,
                  { id },
              );
    }
}
