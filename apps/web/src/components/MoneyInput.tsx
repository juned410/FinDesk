import { TextInput, type TextInputProps } from '@mantine/core';

interface MoneyInputProps extends Omit<TextInputProps, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  allowNegative?: boolean;
}

/**
 * Amount field that keeps the value as a string ("1234.50"), never a float, so paise are exact.
 * Accepts digits, one decimal point and up to 2 decimals; commas are ignored.
 */
export function MoneyInput({ value, onChange, allowNegative = false, ...rest }: MoneyInputProps) {
  const pattern = allowNegative ? /^-?\d*\.?\d{0,2}$/ : /^\d*\.?\d{0,2}$/;
  return (
    <TextInput
      inputMode="decimal"
      autoComplete="off"
      leftSection="₹"
      value={value}
      onChange={(e) => {
        const next = e.currentTarget.value.replace(/,/g, '').trim();
        if (pattern.test(next)) onChange(next);
      }}
      classNames={{ input: 'amount' }}
      {...rest}
    />
  );
}
