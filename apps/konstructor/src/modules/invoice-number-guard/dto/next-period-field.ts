import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/**
 * Признак `isNextPeriod` для DTO документов со счётом: КП и счёт следующего
 * периода отдела сервиса. Поля самой сделки держат действующий комплект, а
 * значения следующего периода конструктор хранит в элементе сервисного смарта.
 */
export const NextPeriodProperty = (): PropertyDecorator =>
    applyDecorators(
        ApiPropertyOptional({
            type: Boolean,
            example: true,
            description:
                'Документ следующего периода отдела сервиса. Номер счёта, который назначил сервер, в поле сделки не пишется: там номер действующего комплекта. Новый номер приходит в ответе (`invoiceNumber`), в элемент следующего периода его кладёт конструктор. Без поля или с false всё как раньше',
        }),
        IsOptional(),
        IsBoolean(),
    );
