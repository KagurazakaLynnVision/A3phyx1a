export interface PlayerCardExportData {
  name: string;
  team?: string;
  region?: string;
  status?: string;
  updatedAt?: string;
  sourceLabel?: string;
  dpi?: string;
  sens?: string;
  edpi?: string;
  cm360?: string;
  pollingRate?: string;
  resolution?: string;
  peripherals: Array<{ label: string; value: string }>;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clipText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '…';
}

export function exportPlayerCardPng(data: PlayerCardExportData): void {
  const width = 960;
  const rows = data.peripherals.slice(0, 7);
  const gridRows = Math.ceil(rows.length / 2);
  const height = 390 + gridRows * 74;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Apple Monochrome Graphite backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#141518');
  bg.addColorStop(1, '#202227');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle top highlight accent line
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(48, 0, 180, 4);

  // Outer card frame
  drawRoundedRect(ctx, 28, 28, width - 56, height - 56, 28);
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Brand tag top-right
  ctx.textAlign = 'right';
  ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillText('小水怪实验室 · 选手资料卡', width - 56, 70);

  // Initials avatar circle
  const avatarX = 96;
  const avatarY = 98;
  ctx.beginPath();
  ctx.arc(avatarX, avatarY, 36, 0, Math.PI * 2);
  ctx.fillStyle = '#2d3138';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = '#f4f4f5';
  const initials = data.name.split('·')[0].trim().slice(0, 2).toUpperCase() || '?';
  ctx.fillText(initials, avatarX, avatarY + 1);

  // Name & metadata
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 34px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(clipText(ctx, data.name, 520), 154, 96);

  const metaParts = [data.team, data.region, data.status].filter(Boolean).join(' · ');
  ctx.font = '500 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.fillText(metaParts || 'Apex Legends Pro Profile', 154, 126);

  // Core numeric stats row
  const stats = [
    { label: 'DPI', value: data.dpi || '—' },
    { label: '灵敏度', value: data.sens || '—' },
    { label: 'eDPI', value: data.edpi || '—' },
    { label: 'cm/360°', value: data.cm360 || '—' },
    { label: '分辨率', value: data.resolution || '—' },
  ];
  const statW = (width - 112 - 48) / stats.length;
  stats.forEach((s, idx) => {
    const x = 56 + idx * (statW + 12);
    const y = 166;
    drawRoundedRect(ctx, x, y, statW, 82, 16);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '500 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillText(s.label, x + 16, y + 30);

    ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = s.label === 'eDPI' && s.value !== '—' ? '#fbbf24' : '#f4f4f5';
    ctx.fillText(clipText(ctx, s.value, statW - 28), x + 16, y + 62);
  });

  // Peripherals 2-col grid
  ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillText('外设配置', 56, 286);

  const cellW = (width - 112 - 16) / 2;
  rows.forEach((r, idx) => {
    const col = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const x = 56 + col * (cellW + 16);
    const y = 304 + rowIdx * 74;
    drawRoundedRect(ctx, x, y, cellW, 60, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.stroke();

    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    ctx.fillText(r.label, x + 16, y + 22);

    ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#f4f4f5';
    ctx.fillText(clipText(ctx, r.value, cellW - 32), x + 16, y + 45);
  });

  // Footer attribution
  ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.textAlign = 'left';
  const footer = `来源：${data.sourceLabel || 'Liquipedia / 社区核验'} · 更新日期：${data.updatedAt || '未标注'}`;
  ctx.fillText(clipText(ctx, footer, width - 120), 56, height - 48);

  const safeName = data.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 32) || 'player';
  const link = document.createElement('a');
  link.download = `${safeName}_apex_card.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
