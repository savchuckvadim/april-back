import { NotFoundException } from '@nestjs/common';
import type {
    TranscriptionPipelineView,
    TranscriptionStoreService,
} from '@lib/call-lib';

/**
 * Чтение полных строк расшифровок по номерам для сборки разговора. Состояния
 * нет: тонкая обёртка над хранилищем, которая отличает «записи нет» (это
 * нормально, цепочка просто рвётся) от сбоя хранилища (он пробрасывается).
 */
export class ConversationRowReader {
    constructor(
        private readonly store: Pick<
            TranscriptionStoreService,
            'findPipelineById'
        >,
    ) {}

    /** Полная строка расшифровки; не нашлась — null, сбой хранилища пробрасывается. */
    async read(id: number): Promise<TranscriptionPipelineView | null> {
        try {
            return await this.store.findPipelineById(String(id));
        } catch (error) {
            if (error instanceof NotFoundException) return null;
            throw error;
        }
    }

    /**
     * Полные строки записей по номерам, в том же порядке; `known` (строка,
     * которую уже прочитали) повторно не читается.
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
