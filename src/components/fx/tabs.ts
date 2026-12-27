export function tabIndexForKey(key: string, current: number, count: number) {
  if (!count) return null;
  switch (key) {
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'ArrowRight': return (current + 1) % count;
    case 'ArrowLeft': return (current + count - 1) % count;
    default: return null;
  }
}
