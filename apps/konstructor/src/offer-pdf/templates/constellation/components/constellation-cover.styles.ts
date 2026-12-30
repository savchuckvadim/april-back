import { brandCoverStyles } from '../../kit/cover/brand-cover.styles';

/**
 * Расстановка титульника «Созвездия»: сеть идёт дугой из правого верхнего угла
 * в левый нижний, свободны левый верх и низ листа.
 */
export const constellationCoverStyles = brandCoverStyles(base => ({
    main: { ...base.main, top: 142, width: 384 },
}));
