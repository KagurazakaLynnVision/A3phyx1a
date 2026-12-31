import { use } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
export { init, graphic, color } from 'echarts/core';
export type { EChartsOption } from 'echarts';
export type ECharts = ReturnType<typeof import('echarts/core').init>;

export function chartMotion() {
  return !document.documentElement.classList.contains('game-mode') &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function watchChartMotion(onChange: (enabled: boolean) => void) {
  let prev = chartMotion();
  const notify = () => {
    const next = chartMotion();
    if (next !== prev) {
      prev = next;
      onChange(next);
    }
  };
  const classObserver = new MutationObserver(notify);
  classObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
  mql.addEventListener('change', notify);
  return () => {
    classObserver.disconnect();
    mql.removeEventListener('change', notify);
  };
}

export function readChartTokens() {
  const styles = getComputedStyle(document.documentElement);
  const get = (key: string, fallback: string) => styles.getPropertyValue(key).trim() || fallback;
  return {
    bgCard: get('--bg-card', '#ffffff'),
    bgCanvas: get('--bg-canvas', '#f5f5f7'),
    textPrimary: get('--text-primary', '#1d1d1f'),
    textMuted: get('--text-muted', '#515158'),
    borderSubtle: get('--border-subtle', 'rgba(0, 0, 0, 0.08)'),
    accent: get('--accent', '#1d1d1f'),
    success: get('--success', '#17612d'),
    danger: get('--danger', '#c92a2a'),
    fontMono: get('--font-mono', 'ui-monospace, monospace'),
  };
}

export function watchChartSize(element: HTMLElement, resize: () => void) {
  let frame = 0;
  let width = element.clientWidth;
  let height = element.clientHeight;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!element.clientWidth || !element.clientHeight ||
          (width === element.clientWidth && height === element.clientHeight)) return;
      width = element.clientWidth;
      height = element.clientHeight;
      resize();
    });
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
