import type { FakeRow } from './fake-filter';

/** Типы двойника Битрикса (`fake-bitrix.ts`): что хранит и что умеет ломать. */

export type FakeEntity = 'deal' | 'company' | 'task' | 'item';

/** Команда записи — пакетная или одиночная. */
export interface FakeCommand {
    entity: FakeEntity;
    kind: 'update' | 'set' | 'complete' | 'approve';
    /** 0 у создания. */
    id: number;
    fields: FakeRow;
}

/** Применённая запись: как и чем дошла. */
export interface FakeWrite extends FakeCommand {
    via: 'batch' | 'single';
}

export interface FakeBitrixOptions {
    deals?: FakeRow[];
    companies?: FakeRow[];
    /** Задачи: `{ ID, STATUS, GROUP_ID, RESPONSIBLE_ID, UF_CRM_TASK }`. */
    tasks?: FakeRow[];
    /** Элементы смартов: `{ id, entityTypeId, stageId, … }`. */
    items?: FakeRow[];
    /** Пакет с такой командой откатывается ЦЕЛИКОМ, а отвечает успехом. */
    rollbackIf?: (command: FakeCommand) => boolean;
    /** Одиночная запись падает. */
    failSingleIf?: (command: FakeCommand) => boolean;
    /** Все чтения падают. */
    failReads?: boolean;
    /** Команды чтения задач в пакете отвечают ошибкой. */
    failTaskList?: boolean;
    /** Первый id новых сделок. */
    nextDealId?: number;
}

/** Запись в ленту или уведомление — как ушли. */
export interface FakeMessage {
    to: string;
    text: string;
}
