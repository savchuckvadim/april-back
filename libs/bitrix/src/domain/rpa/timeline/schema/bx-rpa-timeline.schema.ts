import { EBxMethod } from 'src/modules/bitrix/core';
import type {
    IBxRpaCommentAddRequest,
    IBxRpaCommentDeleteRequest,
    IBxRpaCommentResponse,
    IBxRpaCommentUpdateRequest,
    IBxRpaTimelineListRequest,
    IBxRpaTimelineListResponse,
} from '../interface/bx-rpa-timeline.interface';

/** rpa.timeline.*: лента элемента RPA. */
export type BxRpaTimelineSchema = {
    [EBxMethod.LIST_FOR_ITEM]: {
        request: IBxRpaTimelineListRequest;
        response: IBxRpaTimelineListResponse;
    };
};

/** rpa.comment.*: комментарии в ленте элемента RPA. */
export type BxRpaCommentSchema = {
    [EBxMethod.ADD]: {
        request: IBxRpaCommentAddRequest;
        response: IBxRpaCommentResponse;
    };
    [EBxMethod.UPDATE]: {
        request: IBxRpaCommentUpdateRequest;
        response: IBxRpaCommentResponse;
    };
    [EBxMethod.DELETE]: {
        request: IBxRpaCommentDeleteRequest;
        response: unknown;
    };
};
