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
