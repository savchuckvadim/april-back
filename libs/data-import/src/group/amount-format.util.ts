/**
 * Число суммы для текста человеку: «88 035», «12 500,50».
 *
 * Не Intl: он ставит неразрывные пробелы, а в комментарии Битрикса и в
 * замечаниях нужен обычный. Копейки — только если они есть.
 */
export function formatAmountNumber(amount: number): string {
    const [integer, cents] = amount.toFixed(2).split('.');
    const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return cents === '00' ? grouped : `${grouped},${cents}`;
}
