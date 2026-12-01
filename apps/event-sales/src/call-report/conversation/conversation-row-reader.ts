import { NotFoundException } from '@nestjs/common';
import type {
    TranscriptionPipelineView,
    TranscriptionStoreService,
} from '@lib/call-lib';
import {
    labelledRowOf,
    type SpeakerLabeller,
} from '../speaker-labels/speaker-labels-row.util';

/**
 * Чтение полных строк расшифровок по номерам для сборки разговора. Состояния
 * нет: тонкая обёртка над хранилищем, которая отличает «записи нет» (это
 * нормально, цепочка просто рвётся) от сбоя хранилища (он пробрасывается).
 *
 * Читатель с разметкой говорящих (`withSpeakerLabels`) подписывает реплики
 * каждой прочитанной записи до склейки — нужна ли разметка, решает настройка
 * портала, сбой разметки оставляет строку как в базе.
 */
export class ConversationRowReader {
    constructor(
        private readonly store: Pick<
            TranscriptionStoreService,
            'findPipelineById'
        >,
        private readonly labeller?: SpeakerLabeller,
    ) {}

    /** Тот же читатель, но с разметкой говорящих; разметки нет — он сам. */
    withSpeakerLabels(
        labeller: SpeakerLabeller | undefined,
    ): ConversationRowReader {
        return labeller
            ? new ConversationRowReader(this.store, labeller)
            : this;
    }

    /** Полная строка расшифровки; не нашлась — null, сбой хранилища пробрасывается. */
    async read(id: number): Promise<TranscriptionPipelineView | null> {
        let row: TranscriptionPipelineView;
        try {
            row = await this.store.findPipelineById(String(id));
        } catch (error) {
            if (error instanceof NotFoundException) return null;
            throw error;
        }

        return labelledRowOf(this.labeller, row);
    }

    /**
     * Полные строки записей по номерам, в том же порядке; `known` (строка,
     * которую уже прочитали и, если нужно, разметили) повторно не читается.
     */
    readMany(
        ids: readonly number[],
        known: TranscriptionPipelineView,
    ): Promise<(TranscriptionPipelineView | null)[]> {
        return Promise.all(
            ids.map(id => (String(id) === known.id ? known : this.read(id))),
        );
    }
}
