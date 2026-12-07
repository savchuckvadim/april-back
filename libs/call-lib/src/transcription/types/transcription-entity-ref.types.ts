/**
 * CRM-сущность звонка в строке расшифровки (колонки entity_type /
 * entity_id): тип как пишет конвейер (`deal`, `lead`) и id строкой.
 */
export interface TranscriptionEntityRef {
    entityType: string;
    entityId: string;
}
