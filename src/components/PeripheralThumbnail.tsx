import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { getPeripheralImageUrl, type PeripheralCatalogItem } from '../data/peripheralCatalog';

interface Props {
  item: PeripheralCatalogItem | null;
  icon: LucideIcon;
  className: string;
}

export function PeripheralThumbnail({ item, icon: Icon, className }: Props) {
  const [failedId, setFailedId] = useState<string>();
  if (!item || item.id === failedId) {
    return <Icon size={16} aria-hidden className="shrink-0 text-[var(--accent-text)]" />;
  }
  return (
    <img
      alt=""
      src={getPeripheralImageUrl(item)}
      onError={() => setFailedId(item.id)}
      className={`shrink-0 object-contain ${className}`}
      loading="lazy"
      draggable={false}
    />
  );
}
