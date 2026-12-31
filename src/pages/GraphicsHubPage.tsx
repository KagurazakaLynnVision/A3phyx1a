import type { ComponentProps } from 'react';
import { DisplayColorStudio } from '../components/DisplayColorStudio';
import { loadView } from '../components/ui/loadView';
import type { VideoSection } from '../config/navigation';
import { VideoConfigPage } from './VideoConfigPage';

const NvidiaPage = loadView(async () => (await import('./NvidiaPage')).NvidiaPage);

// The section switcher lives in the shared SubNav, next to 启动项 and 键位.
export function GraphicsHubPage({ section, ...props }: ComponentProps<typeof VideoConfigPage> & {
  section: VideoSection;
}) {
  return section === 'cfg' ? <VideoConfigPage {...props} /> :
    section === 'color' ? <DisplayColorStudio /> : <NvidiaPage {...props} />;
}
