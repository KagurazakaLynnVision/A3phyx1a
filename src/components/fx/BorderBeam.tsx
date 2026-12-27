// Magic UI · MIT · Copyright (c) Magic UI
// https://github.com/magicuidesign/magicui/blob/main/apps/www/registry/magicui/border-beam.tsx
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

type BorderBeamProps = { className?: string };

export function BorderBeam({ className = '' }: BorderBeamProps) {
  if (useMotionDisabled()) return null;
  return <span aria-hidden="true" className={`fx-beam ${className}`} />;
}
