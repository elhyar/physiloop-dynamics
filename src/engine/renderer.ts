import {
  BACKGROUND_THEMES,
  BackgroundThemeId,
  RenderFrameState,
} from './types';
import {
  metersToPx,
  VIDEO_HEIGHT_PX,
  VIDEO_WIDTH_PX,
} from './units';

/**
 * Minimal Full-Frame 1080 x 1920 Video Renderer (Section 9).
 *
 * Used identically for live studio preview and deterministic offline 60 FPS MP4 encoding.
 * Renders ONLY:
 * 1. Clean full-frame background (Charcoal, Dark Blue, Light Gray, or Black).
 * 2. "PhysiLoop" signature near the top.
 * 3. Challenge title underneath it.
 * 4. The actual physical simulation (large & visually prominent).
 * 5. One essential counter or countdown when necessary.
 * 6. A short final result when completed or timed out.
 */
export function renderSimulationFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: RenderFrameState,
  backgroundId: BackgroundThemeId
): void {
  const theme = BACKGROUND_THEMES[backgroundId] ?? BACKGROUND_THEMES.charcoal;

  ctx.save();

  // 1. Clean full-frame background
  ctx.fillStyle = theme.canvasBg;
  ctx.fillRect(0, 0, VIDEO_WIDTH_PX, VIDEO_HEIGHT_PX);

  // 2. Accumulated background trajectory lines (e.g., Game 17 Bounce Drawing)
  if (frame.backgroundLines && frame.backgroundLines.length > 0) {
    for (const seg of frame.backgroundLines) {
      ctx.save();
      ctx.globalAlpha = seg.opacity ?? 1;
      ctx.strokeStyle = seg.stroke;
      ctx.lineWidth = seg.lineWidthPx;
      ctx.lineCap = seg.lineCap ?? 'round';
      ctx.beginPath();
      ctx.moveTo(metersToPx(seg.x1), metersToPx(seg.y1));
      ctx.lineTo(metersToPx(seg.x2), metersToPx(seg.y2));
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. Polygons
  for (const poly of frame.polygons) {
    if (poly.points.length < 3) continue;
    ctx.save();
    ctx.globalAlpha = poly.opacity ?? 1;
    ctx.beginPath();
    ctx.moveTo(metersToPx(poly.points[0].x), metersToPx(poly.points[0].y));
    for (let i = 1; i < poly.points.length; i++) {
      ctx.lineTo(metersToPx(poly.points[i].x), metersToPx(poly.points[i].y));
    }
    ctx.closePath();
    if (poly.fill) {
      ctx.fillStyle = poly.fill;
      ctx.fill();
    }
    if (poly.stroke) {
      ctx.strokeStyle = poly.stroke;
      ctx.lineWidth = poly.lineWidthPx ?? 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Solid physical ring arcs
  for (const arc of frame.arcs) {
    ctx.save();
    ctx.globalAlpha = arc.opacity ?? 1;
    ctx.strokeStyle = arc.stroke === 'THEME_WALL' ? theme.wallColor : arc.stroke === 'THEME_MUTED' ? theme.wallMutedColor : arc.stroke;
    ctx.lineWidth = Math.max(2, metersToPx(arc.thickness));
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(
      metersToPx(arc.x),
      metersToPx(arc.y),
      metersToPx(arc.radius),
      arc.startAngle,
      arc.endAngle
    );
    ctx.stroke();
    ctx.restore();
  }

  // 5. Physical boxes / platforms / destructible blocks / rotating blades / square bodies
  for (const box of frame.boxes) {
    ctx.save();
    ctx.globalAlpha = box.opacity ?? 1;
    ctx.translate(metersToPx(box.x), metersToPx(box.y));
    ctx.rotate(box.rotation);
    const w = metersToPx(box.halfW * 2);
    const h = metersToPx(box.halfH * 2);
    if (box.fill) {
      ctx.fillStyle = box.fill === 'THEME_WALL' ? theme.wallColor : box.fill === 'THEME_MUTED' ? theme.wallMutedColor : box.fill;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    }
    if (box.stroke) {
      ctx.strokeStyle = box.stroke === 'THEME_WALL' ? theme.wallColor : box.stroke;
      ctx.lineWidth = box.lineWidthPx ?? 2;
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
    }
    if (box.label) {
      ctx.fillStyle = box.labelColor ?? theme.primaryText;
      ctx.font = `700 ${Math.max(18, Math.min(42, Math.floor(h * 0.62)))}px Inter, system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(box.label, 0, 1);
    }
    ctx.restore();
  }

  // 6. Segments (tracks, gates, ramps)
  for (const seg of frame.segments) {
    ctx.save();
    ctx.globalAlpha = seg.opacity ?? 1;
    ctx.strokeStyle = seg.stroke === 'THEME_WALL' ? theme.wallColor : seg.stroke === 'THEME_MUTED' ? theme.wallMutedColor : seg.stroke;
    ctx.lineWidth = seg.lineWidthPx;
    ctx.lineCap = seg.lineCap ?? 'round';
    ctx.beginPath();
    ctx.moveTo(metersToPx(seg.x1), metersToPx(seg.y1));
    ctx.lineTo(metersToPx(seg.x2), metersToPx(seg.y2));
    ctx.stroke();
    ctx.restore();
  }

  // 7. Dynamic balls & circular nodes
  for (const circle of frame.circles) {
    const cx = metersToPx(circle.x);
    const cy = metersToPx(circle.y);
    const r = Math.max(1.5, metersToPx(circle.radius));

    ctx.save();
    ctx.globalAlpha = circle.opacity ?? 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (circle.fill) {
      ctx.fillStyle = circle.fill === 'THEME_WALL' ? theme.wallColor : circle.fill;
      ctx.fill();
    }
    if (circle.stroke) {
      ctx.strokeStyle = circle.stroke === 'THEME_WALL' ? theme.wallColor : circle.stroke;
      ctx.lineWidth = circle.lineWidthPx ?? 2.5;
      ctx.stroke();
    }

    // Subtle physical orientation tick when rotation is provided and radius >= 14px so real angular spin is visible
    if (circle.rotation !== undefined && r >= 14 && circle.fill) {
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.lineWidth = Math.max(2, r * 0.11);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(circle.rotation) * (r * 0.22), cy + Math.sin(circle.rotation) * (r * 0.22));
      ctx.lineTo(cx + Math.cos(circle.rotation) * (r * 0.78), cy + Math.sin(circle.rotation) * (r * 0.78));
      ctx.stroke();
    }

    if (circle.label) {
      ctx.fillStyle = circle.labelColor ?? '#0B0F17';
      ctx.font = `700 ${Math.max(14, Math.floor(r * 0.85))}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(circle.label, cx, cy + 1);
    }
    ctx.restore();
  }

  // 8. Minimal gameplay labels (e.g. "x2", "x3" gates or track numbers)
  for (const lbl of frame.labels) {
    ctx.save();
    ctx.globalAlpha = lbl.opacity ?? 1;
    ctx.fillStyle = lbl.color === 'THEME_TEXT' ? theme.primaryText : lbl.color === 'THEME_SECONDARY' ? theme.secondaryText : lbl.color;
    ctx.font = `${lbl.weight ?? 700} ${lbl.fontSizePx}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.textAlign = lbl.align ?? 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl.text, metersToPx(lbl.x), metersToPx(lbl.y));
    ctx.restore();
  }

  // 9. Header: "PhysiLoop" signature near the top + Challenge Title underneath
  ctx.fillStyle = theme.secondaryText;
  ctx.font = '600 30px Inter, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('PhysiLoop', VIDEO_WIDTH_PX * 0.5, 86);

  ctx.fillStyle = theme.primaryText;
  drawWrappedCenteredTitle(ctx, frame.challengeTitle, VIDEO_WIDTH_PX * 0.5, 136, 940, 50);

  // 10. ONE essential counter or countdown near bottom when provided
  if (frame.counterText) {
    ctx.fillStyle = theme.primaryText;
    ctx.font = '700 44px Inter, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(frame.counterText, VIDEO_WIDTH_PX * 0.5, 1775);
  }

  // 11. Short final result overlay when challenge ends
  if (frame.result.status !== 'running' && frame.result.headline) {
    const pillW = 780;
    const pillH = 128;
    const px = (VIDEO_WIDTH_PX - pillW) * 0.5;
    const py = 1600;

    ctx.save();
    ctx.fillStyle = backgroundId === 'light-gray' ? 'rgba(17, 24, 39, 0.92)' : 'rgba(12, 14, 18, 0.90)';
    roundRectPath(ctx, px, py, pillW, pillH, 22);
    ctx.fill();

    ctx.strokeStyle =
      frame.result.winnerColor ??
      (frame.result.status === 'failure' ? '#F87171' : '#34D399');
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 44px Inter, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(frame.result.headline, VIDEO_WIDTH_PX * 0.5, py + pillH * 0.5);
    ctx.restore();
  }

  ctx.restore();
}

function drawWrappedCenteredTitle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  centerX: number,
  startY: number,
  maxWidth: number,
  fontSizePx: number
): void {
  ctx.font = `700 ${fontSizePx}px Inter, system-ui, -apple-system, sans-serif`;
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  const lineHeight = fontSizePx * 1.22;
  for (let i = 0; i < Math.min(2, lines.length); i++) {
    ctx.fillText(lines[i], centerX, startY + i * lineHeight);
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
