// Motion Primitives · MIT · Copyright (c) 2024 ibelick
// https://github.com/ibelick/motion-primitives/blob/main/components/core/spotlight.tsx
type SpotlightProps = { edge?: boolean };

export function Spotlight({ edge = false }: SpotlightProps) {
  return <span aria-hidden="true" className={edge ? 'fx-spot fx-edge' : 'fx-spot'} />;
}
