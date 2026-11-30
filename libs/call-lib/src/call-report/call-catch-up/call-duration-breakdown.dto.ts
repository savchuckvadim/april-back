import { ApiProperty } from '@nestjs/swagger';
import type { CallDurationBreakdown } from './call-catch-up.types';

/**
 * Раскладка звонков по длительности — в ответе скана и в итоге догона за
 * период. Граница включается в бóльшую группу: ровно 3 минуты — во вторую.
 */
export class CallDurationBreakdownDto implements CallDurationBreakdown {
    @ApiProperty({
        description: 'Звонки короче 3 минут.',
        example: 40,
        type: Number,
    })
    upTo3Min: number;

    @ApiProperty({
        description: 'Звонки от 3 до 10 минут.',
        example: 12,
        type: Number,
    })
    from3to10Min: number;

    @ApiProperty({
        description: 'Звонки от 10 до 25 минут.',
        example: 6,
        type: Number,
    })
    from10to25Min: number;

    @ApiProperty({
        description: 'Звонки от 25 минут и дольше.',
        example: 2,
        type: Number,
    })
    from25Min: number;
}
