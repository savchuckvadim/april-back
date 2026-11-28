import 'reflect-metadata';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import {
    AnalysisPreviewTextCheckpointDto,
    AnalysisPreviewTextDealProgressDto,
    AnalysisPreviewTextMethodologyDto,
    AnalysisPreviewTextNextStepDto,
    AnalysisPreviewTextObjectionDto,
    AnalysisPreviewTextSectionDto,
} from '../dto/analysis-preview-texts-parts.dto';
import {
    AnalysisPreviewTextSetDto,
    AnalysisPreviewTextsDto,
} from '../dto/analysis-preview-texts.dto';
import { AnalysisPreviewResultDto } from '../dto/analysis-preview-result.dto';

/**
 * Описание блока текстов разбора в ответе админки (Swagger): у каждого поля
 * есть описание по-русски без кодов, необязательные части помечены
 * необязательными, блок подключён к итогу проверки.
 */

interface SwaggerField {
    name: string;
    description: string;
    required: boolean;
}

/** Поля класса из метаданных Swagger. */
function fieldsOf(dto: { prototype: object }): SwaggerField[] {
    const names = (
        (Reflect.getMetadata(
            DECORATORS.API_MODEL_PROPERTIES_ARRAY,
            dto.prototype,
        ) as string[] | undefined) ?? []
    ).map(name => name.replace(/^:/, ''));

    return names.map(name => {
        const options = Reflect.getMetadata(
            DECORATORS.API_MODEL_PROPERTIES,
            dto.prototype,
            name,
        ) as { description?: string; required?: boolean };

        return {
            name,
            description: options.description ?? '',
            required: options.required !== false,
        };
    });
}

const DTOS = [
    AnalysisPreviewTextsDto,
    AnalysisPreviewTextSetDto,
    AnalysisPreviewTextSectionDto,
    AnalysisPreviewTextObjectionDto,
    AnalysisPreviewTextNextStepDto,
    AnalysisPreviewTextCheckpointDto,
    AnalysisPreviewTextMethodologyDto,
    AnalysisPreviewTextDealProgressDto,
];

describe('DTO текстов разбора проверки: описание для админки', () => {
    it.each(DTOS.map(dto => [dto.name, dto] as const))(
        '%s: у каждого поля описание по-русски',
        (_name, dto) => {
            const fields = fieldsOf(dto);

            expect(fields.length).toBeGreaterThan(0);
            for (const field of fields) {
                expect(field.description).toMatch(/[а-яё]/i);
            }
        },
    );

    it('обязательны только название раздела, формулировка возражения, признак шага, пункт методики и тексты «после»', () => {
        const requiredOf = (dto: { prototype: object }) =>
            fieldsOf(dto)
                .filter(field => field.required)
                .map(field => field.name);

        expect(requiredOf(AnalysisPreviewTextsDto)).toEqual(['after']);
        expect(requiredOf(AnalysisPreviewTextSetDto)).toEqual([]);
        expect(requiredOf(AnalysisPreviewTextSectionDto)).toEqual(['title']);
        expect(requiredOf(AnalysisPreviewTextObjectionDto)).toEqual([
            'objection',
        ]);
        expect(requiredOf(AnalysisPreviewTextNextStepDto)).toEqual(['set']);
        expect(requiredOf(AnalysisPreviewTextCheckpointDto)).toEqual([
            'title',
            'status',
        ]);
        expect(requiredOf(AnalysisPreviewTextMethodologyDto)).toEqual([
            'checkpoints',
        ]);
    });

    it('итог проверки несёт необязательный блок текстов', () => {
        const texts = fieldsOf(AnalysisPreviewResultDto).find(
            field => field.name === 'texts',
        );

        expect(texts?.required).toBe(false);
        expect(texts?.description).toMatch(/Тексты/);
    });
});
