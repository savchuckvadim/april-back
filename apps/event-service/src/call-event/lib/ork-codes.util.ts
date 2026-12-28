import {
    EnumOrkEventCommunication,
    EnumOrkEventInitiative,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { normalizeCallingEventType } from '../types/calling-event.enum';

const findCode = <T extends string>(
    codes: Record<string, T>,
    code: string,
): T | undefined => Object.values(codes).find(value => value === code);

/** Тип события из формы → код типа в «ОРК История». */
export const orkEventTypeCode = (code: string): string =>
    `et_ork_${normalizeCallingEventType(code)}`;

/** Тип коммуникации из формы; не указан или неизвестен — звонок. */
export const orkCommunicationCode = (
    code: string | undefined,
): EnumOrkEventCommunication =>
    findCode(EnumOrkEventCommunication, `ec_ork_${code}`) ??
    EnumOrkEventCommunication.ec_ork_call;

/** Инициатива из формы; не указана или неизвестна — исходящая. */
export const orkInitiativeCode = (
    code: string | undefined,
): EnumOrkEventInitiative =>
    findCode(EnumOrkEventInitiative, `ei_ork_${code}`) ??
    EnumOrkEventInitiative.ei_ork_outgoing;
