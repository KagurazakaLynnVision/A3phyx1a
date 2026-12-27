// Magic UI · MIT · Copyright (c) Magic UI
// https://github.com/magicuidesign/magicui/blob/main/apps/www/registry/magicui/animated-shiny-text.tsx
import type { ComponentPropsWithoutRef } from 'react';
import { useEntryMotion } from './useEntryMotion';

type AnimatedShinyTextProps = ComponentPropsWithoutRef<'span'>;

export function AnimatedShinyText({ className = '', ...props }: AnimatedShinyTextProps) {
  const shine = useEntryMotion();
  return <span {...props} className={`fx-badge ${className}`} data-shine={shine} />;
}
