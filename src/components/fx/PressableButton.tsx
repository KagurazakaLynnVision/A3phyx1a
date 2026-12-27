import type { ComponentPropsWithoutRef } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

type PressableButtonProps = ComponentPropsWithoutRef<'button'>;

export function PressableButton({ className = '', ...props }: PressableButtonProps) {
  const disabled = useMotionDisabled();
  return <button type="button" {...props} className={`fx-press ${className}`} data-pressable={!disabled} />;
}
