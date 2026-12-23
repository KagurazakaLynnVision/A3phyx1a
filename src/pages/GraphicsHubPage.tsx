import type { ComponentProps } from 'react';
import { DisplayColorStudio } from '../components/DisplayColorStudio';
import { loadView } from '../components/ui/loadView';
import { VideoConfigPage } from './VideoConfigPage';

const NvidiaPage = loadView(async () => (await import('./NvidiaPage')).NvidiaPage);
const sections = [['cfg', '画质 CFG'], ['color', '显示器调色与滤镜'], ['nvidia', 'N 卡 3D 优化']] as const;
export type GraphicsSection = typeof sections[number][0];

export function GraphicsHubPage({ section, onChange, ...props }: ComponentProps<typeof VideoConfigPage> & {
  section: GraphicsSection;
  onChange: (section: GraphicsSection) => void;
}) {
  return <>
    <div role="group" aria-label="画质" className="liquid-glass-segment mb-5 inline-flex max-w-full rounded-full p-1">
      {sections.map(([id, title]) => (
        <button key={id} type="button" aria-pressed={id === section} onClick={() => onChange(id)}
          className={`cursor-pointer rounded-full px-2 py-2 text-xs font-semibold transition-colors sm:px-5 sm:text-sm ${
            id === section ? 'liquid-glass-lens text-[var(--accent-text)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}>
          {title}
        </button>
      ))}
    </div>
    {section === 'cfg' ? <VideoConfigPage {...props} /> :
      section === 'color' ? <DisplayColorStudio /> : <NvidiaPage {...props} />}
  </>;
}
