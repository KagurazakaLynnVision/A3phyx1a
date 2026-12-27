// Motion Primitives · MIT · Copyright (c) 2024 ibelick
// https://github.com/ibelick/motion-primitives/blob/main/components/core/text-effect.tsx
import { useEffect, useState } from 'react';
import { useEntryMotion } from './useEntryMotion';
import { staggerDelay, titleWords } from './timing';

const seen = new Set<string>();
type TextEffectProps = { page: string; children: string };

export function TextEffect({ page, children }: TextEffectProps) {
  const enter = useEntryMotion();
  const [first] = useState(() => !seen.has(page));
  useEffect(() => { seen.add(page); }, [page]);

  if (!first || !enter) return children;
  return titleWords(children).map((word, index) => (
    <span key={index} className="fx-word" style={{ animationDelay: `${staggerDelay(index, false)}ms` }}>
      {word}
    </span>
  ));
}
