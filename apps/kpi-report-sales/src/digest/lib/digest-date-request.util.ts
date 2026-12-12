import { BadRequestException } from '@nestjs/common';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { assertIsoDate, DigestDateError } from './digest-period.util';

/** Дата из запроса ручек дайджеста: неверная — 400 с текстом ошибки. */
export function digestDateOr400(value: string): IsoDate {
    try {
        return assertIsoDate(value);
    } catch (error) {
        if (error instanceof DigestDateError) {
            throw new BadRequestException(error.message);
        }
        throw error;
    }
}
